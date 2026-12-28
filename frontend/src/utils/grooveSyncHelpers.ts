import type { GrooveSyncSession, Playhead, SharedSong } from '@/services/grooveSyncService';
import type { ChartRendition } from '@/types/chartRendition';
import { decodeFromSharedSong, encodeGenerateRequest, encodeSharedSong } from '@/types/renditionCodec';
import { layoutToOptions, type RenderParams } from './chartLayout';
import { formatKey, type BarstockSongSummary, type SongSummary } from '@/types/catalog';
import type { HoldingKind } from '@/types/songFormat';
import { EMBER_OUTLINE_FOCUS } from '@/components/ui/choiceClasses';
import { normalizeForSearch } from './textNormalize';
import type { DerivedChart } from './derivedChart';

/**
 * Compute the follower's display page based on leader's current page.
 * In Page 2 mode, the follower sees one "screen" ahead of the leader.
 */
export function computeFollowerPage(
  leaderPage: number,
  pageCount: number,
  page2Mode: boolean,
  visiblePages: number = 1
): number {
  if (!page2Mode) return leaderPage;
  return Math.min(leaderPage + visiblePages, Math.max(0, pageCount - 1));
}

/**
 * Clamp the follower's display page (0-indexed) to the follower's OWN page
 * count (#683, ruling 4). The leader's page indexes the leader's copy; the
 * follower shows their own, which can be shorter (a differing version, or a
 * different engraving), so the page never runs past their last page. Applies
 * to every PDF path, hosted included. `ownPageCount <= 0` means the
 * follower's document has not loaded yet: the page is returned unchanged.
 * Never negative.
 */
export function clampFollowerPage(page: number, ownPageCount: number): number {
  const atLeastFirst = Math.max(0, page);
  if (ownPageCount <= 0) return atLeastFirst;
  return Math.min(atLeastFirst, ownPageCount - 1);
}

/**
 * Check if the follower is waiting for the leader to advance
 * (leader is on the last displayable page in Page 2 mode).
 */
export function isWaitingForNextPage(
  leaderPage: number,
  pageCount: number,
  page2Mode: boolean,
  visiblePages: number = 1
): boolean {
  if (!page2Mode || pageCount === 0) return false;
  return leaderPage + visiblePages >= pageCount;
}

/**
 * Class set for the follower toolbar's "Page 2" pill (#622 follow-up).
 * Ruling 11 (2026-09-17): selection is the ember outline (2px accent-strong
 * border, unfilled), never filled ember — filled ember is reserved for
 * actions. The pill previously filled solid `bg-accent-strong` when on;
 * this keeps the same translucent/backdrop-blur base in both states and
 * composes `ui/choiceClasses`'s own `EMBER_OUTLINE_FOCUS` fragment on top
 * when selected — imported rather than re-typed, so the pill's outline and
 * its keyboard-focus treatment can never drift from every other ember-
 * outline control (the Chart Options modal's choice chips included).
 */
export function page2PillStateClasses(selected: boolean): string {
  const base = 'bg-black/60 backdrop-blur-md text-ink-strong border-2 border-line';
  return selected ? `${base} font-semibold ${EMBER_OUTLINE_FOCUS}` : base;
}

/**
 * Format a duration in seconds to a human-readable string.
 * e.g. 90 -> "1m 30s", 45 -> "45s"
 */
export function formatDuration(seconds: number): string {
  if (seconds < 0) seconds = 0;
  const s = Math.floor(seconds);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}

/**
 * The follower's "Concert: E♭" line. The wire key is LilyPond-style ('ef',
 * 'cs') or catalog-style ('Eb'); `formatKey` is the one display formatter.
 * An uploaded PDF has no key to show (#683), so it gets no label.
 */
export function concertKeyLabel(song: SharedSong | null | undefined): string | null {
  if (!song || song.source === 'pdf') return null;
  return `Concert: ${formatKey(song.concertKey)}`;
}

/** The toast when the leader changes key: "Key: E♭". */
export function keyChangeNoticeText(key: string): string {
  return `Key: ${formatKey(key)}`;
}

/**
 * The leader's copy is in their own Drive (#683): there is no hosted copy to
 * fall back to. A `'pdf'` source counts without the mark, since we host no
 * PDFs.
 */
export function isUserHeldSong(song: SharedSong | null | undefined): boolean {
  if (!song) return false;
  return song.userHeld === true || song.source === 'pdf';
}

/**
 * Which song a session is on (#683): chart id + title + user-held. Two catalog
 * rows can share a chart id and differ by title; two different charts can
 * share a title. Every "is this the same song" question asks this, never the
 * title alone. Null for no song. An uploaded PDF with no chart id also
 * carries the hash of its bytes; one song of a PDF with many songs also its
 * page range.
 */
export function sharedSongIdentity(song: SharedSong | null | undefined): string | null {
  if (!song) return null;
  const base = `${song.chartId ?? ''}\u0000${song.title}\u0000${isUserHeldSong(song) ? 'held' : ''}`;
  // An uploaded PDF with no chart id has nothing but a title to tell it from
  // another PDF of the same title, so it adds the hash of its bytes (its wire
  // `version`): two same-titled PDFs are two songs. Every other share keeps
  // the identity it always had.
  const withBytes = !song.chartId && song.source === 'pdf' && song.version ? `${base}\u0000${song.version}` : base;
  // One song of a PDF with many songs: the songs share the bytes (and may share a title), so the page range
  // tells them apart, chart id or not. A share without pages keeps the identity above unchanged.
  return song.pages ? `${withBytes}\u0000p${song.pages}` : withBytes;
}

/** Same song by `sharedSongIdentity`. No song on either side is never the same song. */
export function isSameSharedSong(
  a: SharedSong | null | undefined,
  b: SharedSong | null | undefined
): boolean {
  if (!a || !b) return false;
  return sharedSongIdentity(a) === sharedSongIdentity(b);
}

/**
 * The chart-reference fields a leader puts on the wire (#683), from the open
 * chart's holding kind and its shelf entry's `chart_id` / `chart_sha256`. One
 * helper for both viewers so they cannot drift. A Drive kind is `userHeld`; a
 * version rides only with an id (it says which copy of that chart), so a Drive
 * chart with no id goes out as `{ userHeld: true }` alone (ruling 2). The one
 * exception is an uploaded PDF: its version is the hash of its bytes, which a
 * follower matches on its own (chart import Phase 1, Decision 10), so it rides
 * with no id too. Absent fields are left off, not set to undefined.
 */
export function chartWireFields(
  kind: HoldingKind,
  chartId: string | null | undefined,
  version: string | null | undefined
): Pick<SharedSong, 'chartId' | 'version' | 'userHeld'> {
  const out: Pick<SharedSong, 'chartId' | 'version' | 'userHeld'> = {};
  if (chartId) out.chartId = chartId;
  if (version && (chartId || kind === 'drive:pdf')) out.version = version;
  if (kind.startsWith('drive:')) out.userHeld = true;
  return out;
}

/**
 * The identity a PDF leader shares for the open chart: its title and the
 * reference fields (render on device, Task 2.10). A Drive row that won over
 * its hosted twin (render switch, driveWins: only such a row carries
 * `hostedTwin`) goes out as that twin's hosted share, exactly as a hosted
 * share goes out today: the twin's title, the chart id and the twin's
 * `chart_sha256` as the version (a hosted LilyPond leader broadcasts its row's
 * sha), no `userHeld`. An off-switch follower resolves it as a hosted song,
 * and an on-switch follower whose Drive copy is another version is told it
 * differs. Every other chart: its own title and chartWireFields, as today.
 */
export function leaderShareIdentity(input: {
  kind: HoldingKind;
  title: string;
  chartId: string | null | undefined;
  version: string | null | undefined;
  hostedTwin?: { song_id: string | null; title: string; chart_sha256?: string } | null;
}): { title: string; wire: Pick<SharedSong, 'chartId' | 'version' | 'userHeld'> } {
  const { kind, title, chartId, version, hostedTwin } = input;
  if (kind === 'drive:lilypond' && hostedTwin) {
    return { title: hostedTwin.title, wire: chartWireFields('hosted:lilypond', chartId, hostedTwin.chart_sha256) };
  }
  return { title, wire: chartWireFields(kind, chartId, version) };
}

export interface ChangeDetectionResult {
  keyChanged?: string;
  octaveChanged?: number;
  songChanged?: string;
}

/**
 * Detect changes between previous and next shared song state.
 * Returns an object describing what changed (empty if nothing changed).
 * A song change is a change of identity (#683), not of title. A PDF has no
 * key, so moving onto one reports no key change.
 */
export function detectChanges(
  prev: SharedSong | null | undefined,
  next: SharedSong | null | undefined
): ChangeDetectionResult {
  const result: ChangeDetectionResult = {};

  if (!prev || !next) return result;

  if (!isSameSharedSong(prev, next)) {
    result.songChanged = next.title;
  }

  if (next.source !== 'pdf' && prev.concertKey !== next.concertKey) {
    result.keyChanged = next.concertKey;
  }

  const prevOctave = prev.octaveOffset ?? 0;
  const nextOctave = next.octaveOffset ?? 0;
  if (prevOctave !== nextOctave) {
    result.octaveChanged = nextOctave;
  }

  return result;
}

/**
 * @deprecated Production code calls `encodeSharedSong` (types/renditionCodec.ts)
 * with the viewer's whole rendition. Kept as a thin adapter so the
 * shared fixture tests (grooveSyncContract.test.ts) keep exercising
 * the one real encoder with loose fields.
 */
export function buildSharePayload(opts: {
  title: string;
  concertKey: string;
  source?: SharedSong['source'];
  octaveOffset?: number;
  currentPage?: number;
  pageCount?: number;
  visiblePages?: number;
  lyricsLanguage?: string | null;
  params?: Record<string, string | boolean> | null;
  tempoBpm?: number | null;
  timeSignature?: string | null;
}): SharedSong {
  const rendition: ChartRendition = {
    title: opts.title,
    concertKey: opts.concertKey,
    octaveOffset: opts.octaveOffset ?? 0,
  };
  if (opts.lyricsLanguage) rendition.lyricsLanguage = opts.lyricsLanguage;
  if (opts.params) rendition.options = opts.params;
  if (opts.tempoBpm != null) rendition.tempoBpm = opts.tempoBpm;
  if (opts.timeSignature) rendition.timeSignature = opts.timeSignature;
  return encodeSharedSong(rendition, {
    source: opts.source ?? 'standard',
    currentPage: opts.currentPage ?? 0,
    pageCount: opts.pageCount ?? 0,
    visiblePageCount: opts.visiblePages,
  });
}

/**
 * Check if a participant's heartbeat is stale.
 * Stale means lastHeartbeatAt is MORE than thresholdMs ago.
 */
export function isParticipantStale(
  lastHeartbeatAt: Date,
  thresholdMs: number = 2 * 60 * 1000,
  now: number = Date.now()
): boolean {
  return now - lastHeartbeatAt.getTime() > thresholdMs;
}

/**
 * Most recent leader liveness signal: max(lastActivityAt, the leader's own
 * participant heartbeat). lastActivityAt is stamped by every leader write and
 * by the leader's 60s heartbeat (#1073); the heartbeat's own lastHeartbeatAt
 * counts as liveness too (#229), so a song parked >2 min on one page never
 * reads as "Leader offline". A missing heartbeat (old-app leader in a
 * mixed-version session) falls back to lastActivityAt.
 */
export function leaderLivenessAt(
  lastActivityAt: Date,
  leaderHeartbeatAt?: Date | null
): Date {
  if (!leaderHeartbeatAt) return lastActivityAt;
  return leaderHeartbeatAt.getTime() > lastActivityAt.getTime()
    ? leaderHeartbeatAt
    : lastActivityAt;
}

/** A leader with no liveness signal for longer than this reads as "Leader
 *  offline" (#55 keeps it; the session itself ends at LEADER_AUTO_END_MS,
 *  grooveSyncSessionEndLogic.ts). */
export const LEADER_STALE_MS = 2 * 60 * 1000;

/**
 * Check if a leader's session is stale (no liveness signal for > threshold).
 * Used to show "Leader offline" UI to followers. Shorter than the 5-min
 * auto-end (#55) — gives followers a way to end stuck sessions sooner.
 * Pass the leader's participant lastHeartbeatAt so the leader's own heartbeat
 * counts as liveness (see leaderLivenessAt).
 */
export function isLeaderStale(
  lastActivityAt: Date,
  leaderHeartbeatAt?: Date | null,
  thresholdMs: number = LEADER_STALE_MS,
  now: number = Date.now()
): boolean {
  return now - leaderLivenessAt(lastActivityAt, leaderHeartbeatAt).getTime() > thresholdMs;
}

/**
 * Stable change-detection key for the follower's PDF load.
 * Page turns and heartbeat-only writes don't change it; song, key, octave,
 * language, params or leader layout (#987) changes do. The song is its identity (#683), not its
 * title: a different chart under the same title is a different load. Keying
 * the load effect on this string (instead of the currentSong object, which
 * gets a new identity on every snapshot) prevents duplicate /generate calls
 * (#229).
 */
export function buildFollowerSongKey(song: SharedSong | null | undefined): string | null {
  // Tempo and time signature are deliberately NOT in the key: they do not
  // change the engraving, so a tempo nudge must not regenerate the follower's
  // PDF. sharedSongEqual (the delivery gate) does see them.
  if (!song) return null;
  const paramsKey = song.params ? JSON.stringify(song.params) : '';
  // The leader's layout changes the engraving (#987). Appended only when
  // present, so a share without one keeps the key it always had.
  const layoutKey = song.layout ? `-layout:${song.layout}` : '';
  return `${sharedSongIdentity(song)}-${song.concertKey}-${song.octaveOffset ?? 0}-${song.lyricsLanguage ?? ''}-${paramsKey}${layoutKey}`;
}

/**
 * The params a follower renders the shared song with (#987): the leader's
 * rendition through the one decode path (`decodeFromSharedSong`, the same one
 * the history row uses), and, when the share names the leader's layout, the
 * three layout names replaced by that level's whole set. The follower's own
 * `mergeRenderParams` then sees an explicit layout and drops its own
 * preference, so the page breaks land where the leader's do. `hideLyrics` is
 * left alone: absent from the share, the follower's preference applies. A
 * share with no layout (an older leader, a BarStock or PDF chart) returns the
 * params unchanged and the follower renders on its own preference.
 */
export function followerRenderParams(song: SharedSong): RenderParams | undefined {
  const params = encodeGenerateRequest(decodeFromSharedSong(song)).params;
  if (!song.layout) return params;
  return { ...params, ...layoutToOptions(song.layout) };
}

function paramsEqual(
  a: Record<string, string | boolean> | undefined,
  b: Record<string, string | boolean> | undefined
): boolean {
  if (a === b) return true;
  const aKeys = a ? Object.keys(a) : [];
  const bKeys = b ? Object.keys(b) : [];
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((k) => a![k] === b?.[k]);
}

/**
 * Null-tolerant playhead comparison (#186 A4). A playhead-only write
 * (leader start/stop/jump/tempo change) must NOT be swallowed by the snapshot
 * delivery gate, so sessionContentEqual folds this in. Compares every derivable
 * field including originAt's instant — a fresh origin re-anchors the follower's
 * extrapolation even when bpm/measure are unchanged.
 */
export function playheadEqual(a: Playhead | null | undefined, b: Playhead | null | undefined): boolean {
  const aa = a ?? null;
  const bb = b ?? null;
  if (aa === bb) return true;
  if (!aa || !bb) return false;
  return (
    aa.bpm === bb.bpm &&
    aa.beatsPerMeasure === bb.beatsPerMeasure &&
    aa.playing === bb.playing &&
    aa.originMeasure === bb.originMeasure &&
    aa.originAt.getTime() === bb.originAt.getTime() &&
    (aa.songSeq ?? null) === (bb.songSeq ?? null)
  );
}

/** The playhead a follower may draw (#1073): the session's playhead only when
 *  it was written for the song now on the session (equal songSeq). Both absent,
 *  a leader on an older build, counts as equal. No song: none. */
export function followedPlayhead(
  session: Pick<GrooveSyncSession, 'currentSong' | 'playhead'> | null | undefined,
): Playhead | null {
  const song = session?.currentSong;
  const playhead = session?.playhead;
  if (!song || !playhead) return null;
  return (song.songSeq ?? null) === (playhead.songSeq ?? null) ? playhead : null;
}

export function sharedSongEqual(a: SharedSong | null, b: SharedSong | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.title === b.title &&
    a.concertKey === b.concertKey &&
    a.source === b.source &&
    (a.octaveOffset ?? 0) === (b.octaveOffset ?? 0) &&
    (a.currentPage ?? 0) === (b.currentPage ?? 0) &&
    (a.pageCount ?? null) === (b.pageCount ?? null) &&
    (a.visiblePages ?? null) === (b.visiblePages ?? null) &&
    (a.lyricsLanguage ?? null) === (b.lyricsLanguage ?? null) &&
    (a.tempoBpm ?? null) === (b.tempoBpm ?? null) &&
    (a.timeSignature ?? null) === (b.timeSignature ?? null) &&
    (a.layout ?? null) === (b.layout ?? null) &&
    (a.chartId ?? null) === (b.chartId ?? null) &&
    (a.version ?? null) === (b.version ?? null) &&
    (a.userHeld ?? null) === (b.userHeld ?? null) &&
    (a.pages ?? null) === (b.pages ?? null) &&
    (a.view ?? null) === (b.view ?? null) &&
    (a.formVersion ?? null) === (b.formVersion ?? null) &&
    (a.songSeq ?? null) === (b.songSeq ?? null) &&
    paramsEqual(a.params, b.params)
  );
}

/**
 * Content comparison for session snapshots (#229).
 *
 * Intentionally IGNORES `lastActivityAt` and every participant's
 * `lastHeartbeatAt`: those change on each heartbeat/page-sync write and would
 * defeat the gate — liveness flows through the service's registry instead
 * (see getSessionLiveness). Participant `joinedAt` is also ignored because
 * parseParticipants fabricates `new Date()` for partial entries, which would
 * make ghost participants unequal on every snapshot.
 *
 * DOES compare `playhead` (#186 A4): a leader's playhead-only write is real
 * content the follower must receive — without it here the delivery gate would
 * swallow start/stop/jump/tempo broadcasts.
 */
export function sessionContentEqual(
  a: GrooveSyncSession | null,
  b: GrooveSyncSession | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.groupId !== b.groupId ||
    a.leaderId !== b.leaderId ||
    a.leaderName !== b.leaderName ||
    // #1081: a Share on another device replaces the doc under a new lead id.
    (a.leadId ?? null) !== (b.leadId ?? null) ||
    a.startedAt.getTime() !== b.startedAt.getTime() ||
    (a.songStartedAt?.getTime() ?? null) !== (b.songStartedAt?.getTime() ?? null)
  ) {
    return false;
  }
  if (!sharedSongEqual(a.currentSong, b.currentSong)) return false;
  if (!playheadEqual(a.playhead, b.playhead)) return false;
  const aUids = Object.keys(a.participants);
  const bUids = Object.keys(b.participants);
  if (aUids.length !== bUids.length) return false;
  return aUids.every((uid) => {
    const pb = b.participants[uid];
    return pb !== undefined && a.participants[uid].name === pb.name;
  });
}

/**
 * Resolve a shared barstock song's chart source text from the catalog by
 * title (#186 A3): the pre-#683 title lookup, kept for its tests and as the
 * origin of the title path's helpers (`findCatalogSongByTitle`). Since #683 a
 * song with a chart id is resolved by id (`resolveFollowerChart`), and a
 * hosted song with none takes the title path over hosted entries there. The
 * normalized fallback (quote-fold + diacritic-strip, #251) covers two catalog
 * snapshots that disagree on apostrophe encoding. Returns null when the song
 * isn't in the catalog, isn't a barstock song, or has no chart content.
 */
export function findBarstockChartSong(
  catalog: readonly SongSummary[],
  title: string
): BarstockSongSummary | null {
  const match = findCatalogSongByTitle(catalog, title);
  if (!match || match.format !== 'barstock' || !match.chart_content) return null;
  return match;
}

/**
 * The catalog row a shared song's title resolves to: exact match first, then
 * the normalized fallback (quote-fold + diacritic-strip, #251). Extracted from
 * `findBarstockChartSong` so the derived-chart branch (#272) resolves the same
 * row by the same rules.
 */
export function findCatalogSongByTitle(
  catalog: readonly SongSummary[],
  title: string | null | undefined
): SongSummary | null {
  if (!title) return null;
  return (
    catalog.find((s) => s.title === title) ??
    catalog.find((s) => normalizeForSearch(s.title) === normalizeForSearch(title)) ??
    null
  );
}

/**
 * Where a follower gets the chart it renders natively, or that it can't and
 * must fall back to the PDF pipeline.
 *
 * A leader on a LilyPond song's chords view (#1087) broadcasts `source:
 * 'barstock'` under that song's title, whose catalog row is `standard`/`custom`
 * with no chart text: the follower opens the PDF until it reads the same form
 * file (Phase 3). It no longer reads `derivedCharts` (#272): that older
 * conversion is another chart than the leader's.
 */
export type FollowerChartSource =
  | { kind: 'native'; song: BarstockSongSummary }
  | { kind: 'pdf' };

const PDF_SOURCE: FollowerChartSource = { kind: 'pdf' };

/**
 * Decide how a follower renders the leader's current song (#186 A3 + #272).
 * Pinned by `tests/fixtures/groove-sync-contracts.json`
 * ("followerChartResolution") — the retired iOS app's `GrooveSyncFollowerRenderLogic.chartSource`
 * agreed case for case.
 *
 * Native rendering requires the leader to have broadcast `barstock` AND a local
 * resolution that actually carries chart text; everything else falls back to
 * the PDF, including an authored barstock row whose content hasn't landed in
 * this client's catalog snapshot yet.
 */
export function resolveFollowerChartSource(
  source: string | null | undefined,
  match: SongSummary | null | undefined
): FollowerChartSource {
  if (source !== 'barstock' || !match) return PDF_SOURCE;
  if (match.format === 'barstock' && match.chart_content) return { kind: 'native', song: match };
  return PDF_SOURCE;
}

/**
 * Present a derived chart (the chords view's, built from a form file) as the
 * barstock catalog row the follower's native render path already knows how to
 * draw, so it reuses the #186 A3 renderer rather than growing a second one.
 */
export function derivedChartAsBarstockSong(
  match: SongSummary,
  chart: DerivedChart
): BarstockSongSummary {
  return {
    ...match,
    format: 'barstock',
    chart_content: chart.chartContent,
    default_key: chart.defaultKey,
    composer: match.composer ?? chart.composer,
    tempo_bpm: match.tempo_bpm ?? chart.tempoBpm,
    time_signature: match.time_signature ?? chart.timeSignature,
  };
}
