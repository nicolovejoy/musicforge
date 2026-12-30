import { DASHBOARD_COPY } from './dashboardShared';

export interface TelemetryDoc {
  event:
    | 'camp_landing_view'
    | 'camp_join_cta'
    | 'landing_view'
    | 'join_cta'
    | 'page_view'
    | 'song_open'
    | 'band_join'
    | 'groove_lead'
    | 'groove_follow'
    | 'app_open'
    | 'pdf_load_failed'
    | 'pdf_load_retried'
    | 'pdf_load_ok'
    | 'engrave_fallback'
    | 'bundle_import_done'
    | 'bundle_import_failed'
    | 'library_fill'
    | 'library_skipped'
    | 'held_copy_refresh'
    | 'signin_done';
  anonId?: string;
  uid?: string;
  path?: string;
  songTitle?: string;
  concertKey?: string;
  instrumentId?: string;
  bandCode?: string;
  groupId?: string;
  /** groove_lead / groove_follow (2026-08-31): the leader's uid, so
   *  concurrent sessions in one group stay attributable. On a lead it
   *  equals the sender's uid; on a follow it names the leader followed. */
  leaderId?: string;
  userAgent?: string;
  platform?: 'web' | 'ios';
  displayName?: string;
  /** Set by `attributeByDevice` (#547): this row carried no uid and was
   *  given the one uid its anonId was seen with elsewhere in the window. */
  matchedByDevice?: boolean;
  /** Set by `attributeByDevice` (#547) on a uid-less row whose anonId was
   *  seen with MORE than one uid in the window: how many. The row keeps no
   *  uid — attributing it to either account would be a guess. */
  deviceAccounts?: number;
  /** Web build id (#547, 2026-09-16) — `<sha7>@<UTC minute>`, stamped by
   *  every web beacon (usageBeacon.ts's __BUILD_ID__, frontend/vite.config.ts).
   *  Absent on iOS rows (their build is in `userAgent`, see docPlatform /
   *  resolveBuild) and on any beacon sent before this shipped. */
  build?: string;
  /** pdf_load_failed/pdf_load_retried (#363). The backend's whitelist is
   *  string-only (see app.py's sanitize_telemetry_event), so status/ms/
   *  attempt round-trip as strings even though they started as numbers on
   *  the client — see usageBeacon's Record<string, string> field type. */
  stage?: string;
  kind?: string;
  status?: string;
  ms?: string;
  /** pdf_load_ok (docs/archive.md): success-path timing.
   *  Same string-only round trip. `source` is 'tap' | 'prefetch' | 'follow';
   *  `cached` is 'true' | 'false' (the backend's own flag — 'false' means a
   *  LilyPond compile ran for that open). downloadMs is absent on the
   *  browse path (react-pdf fetches the URL itself, so renderMs includes
   *  the download there); renderMs is absent for a prefetch. */
  source?: string;
  cached?: string;
  serverMs?: string;
  generateMs?: string;
  downloadMs?: string;
  renderMs?: string;
  /** pdf_load_ok (render on device, Task 3.5): true when the PDF was engraved
   *  in the browser. The one boolean the backend keeps (app.py's
   *  sanitize_telemetry_event allowlist); absent on every other open. An
   *  engraved cold open also sends cached='false', so readers check this first. */
  engravedHere?: boolean;
  /** engrave_fallback (render-on-device crumbs): why the server drew a chart
   *  the device could have engraved. Strings only, like every beacon field;
   *  the reason list is in renderOnDeviceDashboardLogic.ts. */
  reason?: string;
  exitCode?: string;
  logTail?: string;
  includeVersion?: string;
  engineBuild?: string;
  /** bundle_import_done / bundle_import_failed: the release tag, the three
   *  counts (strings), and on a failure the error kind. `ms` is shared. */
  release?: string;
  added?: string;
  revised?: string;
  skipped?: string;
  errorKind?: string;
  /** library_fill (device library, a first fill or an update that did something):
   *  `mode` is 'fill' | 'update'; the counts are strings; `includeVersion` and
   *  `ms` are shared with the crumbs above; `includeFetched` is 'true' when the
   *  pass downloaded the Include zip, absent otherwise. library_skipped carries
   *  `message`, the error text on one line, at most 160 characters. */
  mode?: string;
  fetched?: string;
  changed?: string;
  restamped?: string;
  removed?: string;
  missing?: string;
  includeFetched?: string;
  message?: string;
  /** held_copy_refresh (one row per finished held copy refresh pass): seven
   *  counts as strings, `changed` shared with library_fill above, and
   *  `stopped` ('gate' | 'refused' | 'throttled' | 'aborted') only when the
   *  pass ended early. No chart, file or title. */
  refreshed?: string;
  failed?: string;
  edited?: string;
  untagged?: string;
  notReady?: string;
  open?: string;
  stopped?: string;
  /** signin_done (#479, stored since #815): 'apple' | 'google' | 'email' |
   *  'password'. Read by `newcomers` for its provider column. The row carries
   *  the verified uid like every beacon and counts as no activity. */
  provider?: string;
  receivedAt: Date;
}

/** Historical rows are immutable. Normalize aliases only at the read boundary. */
export function normalizeTelemetryDoc(doc: TelemetryDoc): TelemetryDoc {
  if (doc.event === 'camp_landing_view' || doc.event === 'landing_view') {
    return { ...doc, event: 'page_view' };
  }
  if (doc.event === 'camp_join_cta') return { ...doc, event: 'join_cta' };
  return doc;
}

export function enrichTelemetryNames(rows: TelemetryDoc[], names: Record<string, string>): TelemetryDoc[] {
  return rows.map(d => ({ ...d, displayName: (d.uid && names[d.uid]) || d.displayName }));
}

/**
 * The device join (#547, "matched by device"). A web beacon always carries
 * the browser's anonId; the uid is stamped server-side from the token, so a
 * row sent while signed out, or by a bundle from before the uid was sent
 * (#519), has an anonId and no uid even when the same browser is signed in
 * on its other rows. Those rows used to surface as a separate "Device …"
 * person. Here every uid-less row whose anonId was seen with exactly ONE uid
 * anywhere in `docs` (earlier or later — the loaded window, not the order,
 * decides) is given that uid and marked `matchedByDevice`; a row whose
 * anonId was seen with two or more uids is left without a uid and marked
 * with `deviceAccounts`, so the people list can say the device is shared;
 * a device never seen with a uid is untouched and stays a device-person.
 *
 * Runs BEFORE `enrichTelemetryNames`, so a joined row then takes the
 * account's resolved name like any other row of that account. Rows that
 * already carry a uid are returned as the same object. Idempotent.
 */
export function attributeByDevice(docs: TelemetryDoc[]): TelemetryDoc[] {
  const uidsByDevice = new Map<string, Set<string>>();
  for (const d of docs) {
    const anonId = d.anonId?.trim();
    const uid = d.uid?.trim();
    if (!anonId || !uid) continue;
    const uids = uidsByDevice.get(anonId) ?? new Set<string>();
    uids.add(uid);
    uidsByDevice.set(anonId, uids);
  }
  if (uidsByDevice.size === 0) return docs;
  return docs.map((d) => {
    if (d.uid?.trim()) return d;
    const anonId = d.anonId?.trim();
    const uids = anonId ? uidsByDevice.get(anonId) : undefined;
    if (!uids) return d;
    if (uids.size === 1) return { ...d, uid: [...uids][0], matchedByDevice: true };
    return { ...d, deviceAccounts: uids.size };
  });
}

/** One `clientErrors` document (#289) as the dashboard reads it. Written only
 *  by the backend's POST /api/client-errors (app.py's sanitize_client_error
 *  is the field whitelist): `uid` is token-verified, `claimedUid` is the
 *  client's own claim and is never an identity here. */
export interface ClientErrorDoc {
  id: string;
  message: string;
  source?: string;
  /** The page the error was reported from — a full URL from the client. */
  url?: string;
  /** Client-supplied UA (the beacon's `userAgent` is server-observed; this
   *  one is not, but it is all the report carries). */
  userAgent?: string;
  /** Always 'web' as written by app.py; the retired iOS app never reported here. */
  platform?: 'web' | 'ios';
  /** Server-verified uid, present only when the reporter was signed in. */
  uid?: string;
  /** Client-claimed uid the server couldn't verify — see app.py. */
  claimedUid?: string;
  receivedAt: Date;
}

export interface DeviceSlice {
  label: string;
  count: number;
}

export interface FeedRow {
  at: Date;
  text: string;
  /** Set when `text` leads with the person's display name, so the dashboard
   *  can link that prefix to their person view (2026-09-17). */
  name?: string;
  personKey?: string;
}

/** Groove Sync usage: sessions started, and follower joins across all sessions. */
export function grooveSyncCounts(docs: TelemetryDoc[]): { leads: number; follows: number } {
  let leads = 0;
  let follows = 0;
  for (const doc of docs) {
    if (doc.event === 'groove_lead') leads++;
    else if (doc.event === 'groove_follow') follows++;
  }
  return { leads, follows };
}

export interface PdfFailureRow {
  at: Date;
  songTitle: string;
  /** e.g. "HTTP 500", "never reached server", "timed out". */
  label: string;
  ms?: number;
  /** 'tap' | 'prefetch' | 'follow' | 'switch' — absent on rows beaconed
   *  before the client sent it (2026-09-04). Lets a follower's failed load
   *  be told from a tap's, as the latency panel already can. */
  source?: string;
}

/**
 * Human label for a pdf_load_failed doc's kind/status chip (#363). `kind` is
 * the coarse http/network/timeout bucket from PdfLoadOutcomeKind
 * (pdfRetryLogic.ts) — `http` carries a status code, the other two don't.
 */
export function pdfFailureLabel(doc: Pick<TelemetryDoc, 'kind' | 'status'>): string {
  switch (doc.kind) {
    case 'http':
      return doc.status ? `HTTP ${doc.status}` : 'HTTP error';
    case 'network':
      return 'never reached server';
    case 'timeout':
      return 'timed out';
    default:
      return doc.kind ?? 'unknown';
  }
}

/**
 * pdf_load_failed events, newest first, for the dashboard's PDF failures
 * panel. Does not include pdf_load_retried — a retry that later succeeds is
 * not a failure the panel needs to surface (see the whitelist comment in
 * app.py for why the event is still captured server-side).
 */
export function pdfFailureRows(docs: TelemetryDoc[], limit?: number): PdfFailureRow[] {
  const rows: PdfFailureRow[] = docs
    .filter((d) => d.event === 'pdf_load_failed')
    .map((d) => {
      const msNum = d.ms !== undefined ? Number(d.ms) : undefined;
      return {
        at: d.receivedAt,
        songTitle: d.songTitle ?? 'Unknown song',
        label: pdfFailureLabel(d),
        ms: msNum !== undefined && !Number.isNaN(msNum) ? msNum : undefined,
        ...(d.source ? { source: d.source } : {}),
      };
    });

  rows.sort((a, b) => b.at.getTime() - a.at.getTime());

  if (limit !== undefined) {
    return rows.slice(0, limit);
  }
  return rows;
}

export interface PdfLatencyRow {
  source: 'tap' | 'follow' | 'prefetch' | 'switch';
  /** pdf_load_ok rows with a numeric `ms`. */
  count: number;
  p50Ms: number;
  p95Ms: number;
  /** Rows the backend flagged cached=false — a LilyPond compile ran on the
   *  server. A browser-engraved open (`engravedHere`) is not one. */
  coldCount: number;
}

const PDF_LATENCY_SOURCES: PdfLatencyRow['source'][] = ['tap', 'follow', 'prefetch', 'switch'];

/**
 * A pdf_load_ok `ms` as a number, or undefined. The contract is a stringified
 * non-negative integer (app.py's string-only sanitize path); anything else —
 * '', ' ', '1e3', 'Infinity' — is skipped rather than coerced into a phantom
 * 0ms open. Shared by pdfLatencyRows, personSongs and the drill-down (#399).
 */
export function beaconMs(ms: string | undefined): number | undefined {
  if (ms === undefined || !/^\d+$/.test(ms)) return undefined;
  return Number(ms);
}

/**
 * Nearest-rank percentile over a non-empty sorted ascending array
 * (p in 0..100). Small-n friendly: with one sample every percentile is
 * that sample, which is what a panel with a small sample wants.
 */
export function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return NaN;
  const rank = Math.ceil((p / 100) * sortedAsc.length);
  return sortedAsc[Math.min(Math.max(rank, 1), sortedAsc.length) - 1];
}

/** "700ms" under a second, "8.4s" from there — what a musician would say. */
export function formatMs(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * Chart load times by source (docs/archive.md, step 4): one
 * row per source that has data, in a fixed order (tap, follow, prefetch,
 * switch) so the panel doesn't reshuffle as rows arrive. `ms` is the total wait
 * (generate + download + render); rows with a missing or non-numeric `ms`
 * are skipped. Unknown `source` values are ignored rather than invented.
 */
export function pdfLatencyRows(docs: TelemetryDoc[]): PdfLatencyRow[] {
  const bySource = new Map<PdfLatencyRow['source'], { ms: number[]; cold: number }>();
  for (const d of docs) {
    if (d.event !== 'pdf_load_ok') continue;
    const source = PDF_LATENCY_SOURCES.find((s) => s === d.source);
    if (!source) continue;
    const ms = beaconMs(d.ms);
    if (ms === undefined) continue;
    const bucket = bySource.get(source) ?? { ms: [], cold: 0 };
    bucket.ms.push(ms);
    if (d.cached === 'false' && d.engravedHere !== true) bucket.cold += 1;
    bySource.set(source, bucket);
  }
  return PDF_LATENCY_SOURCES.flatMap((source) => {
    const bucket = bySource.get(source);
    if (!bucket) return [];
    const sorted = [...bucket.ms].sort((a, b) => a - b);
    return [{
      source,
      count: sorted.length,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      coldCount: bucket.cold,
    }];
  });
}

export interface ActivityCounts {
  /** Distinct identities across page_view / app_open / song_open. */
  users: number;
  /** Distinct identities with >=1 song_open. */
  songOpeners: number;
  /** Count of song_open events. */
  songOpens: number;
  /** Distinct non-empty songTitle over song_open. */
  distinctSongs: number;
}

/** The three events the Activity panel counts as "activity". `page_view`
 *  has had no sender since #542 pruned the camp `/join` landing beacon, but
 *  historical rows are immutable and still carry it (and `landing_view` /
 *  `camp_landing_view`, which normalizeTelemetryDoc folds into it), so it
 *  stays counted — dropping it would silently erase past activity. */
const ACTIVITY_EVENTS: ReadonlySet<TelemetryDoc['event']> = new Set(['page_view', 'app_open', 'song_open']);

/** What the Activity panel's 30d stream keeps: the activity events, plus
 *  `signin_done` (#815), which only supplies the newcomers list's provider
 *  and is counted as no activity anywhere. A month of pdf_load_* rows would
 *  sit in state for nothing. */
export const keepActivity = (d: TelemetryDoc): boolean =>
  ACTIVITY_EVENTS.has(d.event) || d.event === 'signin_done';

/**
 * Activity identity: `displayName || uid || anonId`, each trimmed, blank
 * falling through to the next (`||`, not `??` — a `??` would keep a '' key).
 * Returns undefined when none is set.
 *
 * Name FIRST (2026-09-17), matching `personKeyFor`. Rows from before #519
 * (2026-09-13) carry only a display name; web rows since carry only a uid,
 * which the dashboard resolves to a name (`enrichTelemetryNames`). Keying uid
 * first listed each person twice across that transition and inflated the
 * Users count by the same amount. Callers must pass name-enriched docs, or
 * post-#519 web rows fall through to their uid and split again.
 *
 * Why not device ids (2026-09-03, after the first cut of the panel reported
 * "36 users this week" for a group of ~19 real people): anonId is
 * per-browser, so it is the last resort for signed-out visitors only.
 *
 * Known merge: two different people with the identical display name count
 * as one. Accepted — the person view makes the same call (ruling 3 on #542),
 * and the "Show people" list makes it visible.
 */
export function activityKey(
  doc: Pick<TelemetryDoc, 'uid' | 'displayName' | 'anonId'>
): string | undefined {
  return doc.displayName?.trim() || doc.uid?.trim() || doc.anonId?.trim() || undefined;
}

/**
 * Activity panel counts (2026-09-03): how many people, and how many songs
 * they viewed, over a window the CALLER has already cut (24h and 30d are the
 * same function on two slices; the 48h "Active users" / "Song opens" tiles
 * are a third, since #542 retired the funnel's separate identity rule and
 * its `computeFunnel`). Identity is `activityKey` (displayName, else
 * uid, else anonId — see its comment); blank keys are ignored for
 * the two people rows but their song opens still count — a chart open with
 * no identity is still a chart open. Song titles match exactly and
 * case-sensitively: title is the song's identity everywhere else in the
 * app, so this is not the place to start normalizing it.
 *
 * Only page_view / app_open / song_open contribute; band_join, the groove
 * pair, and the pdf_load_* diagnostics are ignored entirely.
 */
export function computeActivity(docs: TelemetryDoc[]): ActivityCounts {
  const users = new Set<string>();
  const songOpeners = new Set<string>();
  const titles = new Set<string>();
  let songOpens = 0;

  for (const doc of docs) {
    if (!ACTIVITY_EVENTS.has(doc.event)) continue;
    const key = activityKey(doc);
    if (key) users.add(key);
    if (doc.event === 'song_open') {
      songOpens++;
      if (key) songOpeners.add(key);
      if (doc.songTitle) titles.add(doc.songTitle);
    }
  }

  return {
    users: users.size,
    songOpeners: songOpeners.size,
    songOpens,
    distinctSongs: titles.size,
  };
}

export interface ActivityPerson {
  /** The `activityKey` this row groups on. */
  key: string;
  /** displayName, or 'Anonymous visitor' when no doc under the key carried one. */
  name: string;
  /** Distinct non-empty anonIds seen under the key — browsers/devices. */
  devices: number;
  platforms: string[];
  /** Count of song_open events under the key. */
  songOpens: number;
  /** Latest receivedAt under the key. */
  lastSeen: Date;
  /** True when the row has no displayName (a signed-out visitor). */
  anonymous: boolean;
  /** Distinct Pacific calendar days (`pacificDay`) with >=1 activity doc under the key. */
  activeDays: number;
  /** Session count over the key's activity docs, sorted by receivedAt: the
   *  first doc starts session 1, and each doc whose gap from the previous
   *  one exceeds SESSION_GAP_MS starts a new session. */
  sessions: number;
  /** The person-view route key for this row (#542) — see `personKeyFor`:
   *  `name:` once a display name is known (that is what merges the iPad
   *  app rows with the web rows), else `uid:`, else `anon:`. */
  personKey: string;
  /** True when any row under the key was attributed by `attributeByDevice`
   *  (#547) — the "matched by device" badge. */
  matchedByDevice: boolean;
  /** For a device-person whose browser was signed in to several accounts
   *  in the window: how many (`deviceAccounts`, the largest seen). 0 when
   *  the device is not shared, and always 0 on a row that has a uid. */
  sharedDeviceAccounts: number;
}

/** A gap strictly greater than this starts a new session in `activityPeople`;
 *  a gap of exactly this long does not. */
export const SESSION_GAP_MS = 60 * 60 * 1000;

/** Number of session breaks (gaps > SESSION_GAP_MS) plus one, over docs'
 *  receivedAt sorted ascending. Empty input has 0 sessions. */
function countSessions(times: Date[]): number {
  if (times.length === 0) return 0;
  const sorted = [...times].sort((a, b) => a.getTime() - b.getTime());
  let sessions = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].getTime() - sorted[i - 1].getTime() > SESSION_GAP_MS) sessions++;
  }
  return sessions;
}

/**
 * The people behind computeActivity's "Users" row: one entry per
 * `activityKey`, over a window the caller has already cut, sorted by
 * lastSeen descending (ties by name, then key, so the order is stable).
 * Same event filter as computeActivity; docs with no key are dropped —
 * there is nothing to list them under.
 */
export function activityPeople(docs: TelemetryDoc[]): ActivityPerson[] {
  const byKey = new Map<string, ActivityPerson & { anonIds: Set<string>; times: Date[] }>();

  for (const doc of docs) {
    if (!ACTIVITY_EVENTS.has(doc.event)) continue;
    const key = activityKey(doc);
    if (!key) continue;
    const name = doc.displayName?.trim();
    const anonId = doc.anonId?.trim();

    let person = byKey.get(key);
    if (!person) {
      person = {
        key,
        name: name || (doc.uid ? `User ${doc.uid.slice(0, 8)}` : 'Anonymous visitor'),
        devices: 0,
        platforms: [],
        songOpens: 0,
        lastSeen: doc.receivedAt,
        anonymous: !name,
        activeDays: 0,
        sessions: 0,
        // Never undefined here: `key` proves at least one of the three is set.
        personKey: personKeyFor(doc) ?? key,
        matchedByDevice: false,
        sharedDeviceAccounts: 0,
        anonIds: new Set(),
        times: [],
      };
      byKey.set(key, person);
    }
    if (doc.matchedByDevice) person.matchedByDevice = true;
    if (doc.deviceAccounts && doc.deviceAccounts > person.sharedDeviceAccounts) {
      person.sharedDeviceAccounts = doc.deviceAccounts;
    }
    const label = platformDeviceLabel(doc);
    if (!person.platforms.includes(label)) person.platforms.push(label);
    person.platforms.sort();
    if (anonId) person.anonIds.add(anonId);
    if (doc.event === 'song_open') person.songOpens++;
    if (doc.receivedAt.getTime() > person.lastSeen.getTime()) person.lastSeen = doc.receivedAt;
    person.times.push(doc.receivedAt);
  }

  return Array.from(byKey.values())
    .map(({ anonIds, times, ...person }) => ({
      ...person,
      devices: anonIds.size,
      activeDays: new Set(times.map(pacificDay)).size,
      sessions: countSessions(times),
    }))
    .sort(
      (a, b) =>
        b.lastSeen.getTime() - a.lastSeen.getTime() ||
        a.name.localeCompare(b.name) ||
        a.key.localeCompare(b.key)
    );
}

/** Dashboard platform filter: 'all' is the default, unfiltered view. */
export type PlatformFilter = 'all' | 'web' | 'ios';

/**
 * Classify a single doc as ios or web. `platform` is only sent by newer
 * clients; `userAgent` starting with `MusicForge/` is the iOS app's native
 * beacon (no `platform` field on older builds). Historical web rows carry
 * neither and fall through to web, same as `classifyDevice`'s 'Other'.
 */
export function docPlatform(doc: Pick<TelemetryDoc, 'platform' | 'userAgent'>): 'web' | 'ios' {
  if (doc.platform === 'ios' || doc.userAgent?.startsWith('MusicForge/')) return 'ios';
  return 'web';
}

/** iOS beacons carry their build in the user agent as `MusicForge/<n>` (see
 *  docPlatform). Extracts the build number, or undefined when the UA
 *  doesn't match — an older/malformed beacon that still classified as iOS
 *  via the `platform` field alone. */
export function iosBuildFromUserAgent(userAgent?: string): string | undefined {
  return userAgent?.match(/^MusicForge\/(\d+)/)?.[1];
}

/**
 * Which build produced one beacon (#547, 2026-09-16 telemetry gap): iOS's
 * `MusicForge/<n>` user agent, or web's own `build` field
 * (usageBeacon.ts's __BUILD_ID__). 'unknown' when neither is present — a
 * pre-#547 web beacon, or an unparseable iOS UA — rather than dropping the
 * row, so a build tally always accounts for every doc it's given. Shared by
 * `buildsInField` and `personDevices`.
 */
export function resolveBuild(doc: Pick<TelemetryDoc, 'platform' | 'userAgent' | 'build'>): string {
  if (docPlatform(doc) === 'ios') return iosBuildFromUserAgent(doc.userAgent) ?? 'unknown';
  return doc.build?.trim() || 'unknown';
}

/** Filter docs by platform. 'all' returns the input unchanged (same reference). */
export function filterByPlatform(docs: TelemetryDoc[], filter: PlatformFilter): TelemetryDoc[] {
  if (filter === 'all') return docs;
  return docs.filter((d) => docPlatform(d) === filter);
}

/**
 * People-per-day series for the dashboard's people panel: one entry per
 * Pacific calendar day for the `days` days ending on `pacificDay(now)`,
 * oldest first, gaps filled with 0. Days are enumerated by calendar
 * arithmetic, not by stepping back from `now` in fixed 24h wall-clock steps
 * (final review, 2026-09-15): the wall-clock approach lands two steps on the
 * same Pacific day (or skips one) across a DST transition — e.g. the
 * 23:00-00:00 Pacific fall-back hour repeats, so 29 nights produced 29
 * labels instead of 30 and silently dropped the oldest day. Instead,
 * `pacificDay(now)` is parsed into a y/m/d triple once, and each label is
 * built from `Date.UTC(y, m - 1, d - i)` — calendar subtraction on a
 * y/m/d that is already the Pacific calendar day needs no further
 * timezone conversion, so this always returns exactly `days` distinct
 * labels, oldest first, DST notwithstanding. Docs are still bucketed by
 * `pacificDay(doc.receivedAt)` as before. Same event/key filter as
 * `computeActivity`; docs outside the enumerated range are ignored.
 */
export function peoplePerDay(
  docs: TelemetryDoc[],
  days: number,
  now: Date
): { day: string; people: number }[] {
  const dayLabels = pacificDayLabels(days, now);
  const knownDays = new Set(dayLabels);

  const peopleByDay = new Map<string, Set<string>>();
  for (const doc of docs) {
    if (!ACTIVITY_EVENTS.has(doc.event)) continue;
    const key = activityKey(doc);
    if (!key) continue;
    const day = pacificDay(doc.receivedAt);
    if (!knownDays.has(day)) continue;
    let people = peopleByDay.get(day);
    if (!people) {
      people = new Set();
      peopleByDay.set(day, people);
    }
    people.add(key);
  }

  return dayLabels.map((day) => ({ day, people: peopleByDay.get(day)?.size ?? 0 }));
}

export interface PeopleWeek {
  /** The week's Monday, as a Pacific `YYYY-MM-DD` label. */
  weekStart: string;
  /** The week's Sunday, same form. */
  weekEnd: string;
  /** Distinct `activityKey`s with >=1 activity doc on the week's days that
   *  fall inside the window. */
  people: number;
  /** True when part of the week lies outside the window: the oldest week,
   *  cut by the window's start, and the current week, which is not over
   *  (even on its Sunday). */
  partial: boolean;
}

/** `YYYY-MM-DD` of a UTC-midnight Date that stands for a calendar day. */
function calendarLabel(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/**
 * People per Pacific calendar week (#479), Monday to Sunday, over the weeks
 * that intersect the `days`-day window ending on `pacificDay(now)`, oldest
 * first. Weeks are formed from `pacificDayLabels`, so the calendar
 * arithmetic is the same DST-safe kind `peoplePerDay` uses, and docs bucket
 * by `pacificDay(doc.receivedAt)` (never the UTC date). Same event/key
 * filter as `peoplePerDay`; docs outside the window's days are ignored.
 * One person counts once in every week they were active, so the weeks do
 * not add up to the window's distinct total.
 */
export function peoplePerWeek(docs: TelemetryDoc[], days: number, now: Date): PeopleWeek[] {
  const dayLabels = pacificDayLabels(days, now);
  if (dayLabels.length === 0) return [];
  const firstDay = dayLabels[0];
  const today = dayLabels[dayLabels.length - 1];

  const weekOfDay = new Map<string, string>();
  const weeks: { weekStart: string; weekEnd: string; people: Set<string> }[] = [];
  for (const label of dayLabels) {
    const [y, m, d] = label.split('-').map(Number);
    // getUTCDay: 0 = Sunday … 6 = Saturday; days back to Monday.
    const back = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
    const weekStart = calendarLabel(new Date(Date.UTC(y, m - 1, d - back)));
    if (weeks[weeks.length - 1]?.weekStart !== weekStart) {
      weeks.push({
        weekStart,
        weekEnd: calendarLabel(new Date(Date.UTC(y, m - 1, d - back + 6))),
        people: new Set(),
      });
    }
    weekOfDay.set(label, weekStart);
  }
  const byStart = new Map(weeks.map((w) => [w.weekStart, w]));

  for (const doc of docs) {
    if (!ACTIVITY_EVENTS.has(doc.event)) continue;
    const key = activityKey(doc);
    if (!key) continue;
    const weekStart = weekOfDay.get(pacificDay(doc.receivedAt));
    if (weekStart) byStart.get(weekStart)!.people.add(key);
  }

  return weeks.map((w) => ({
    weekStart: w.weekStart,
    weekEnd: w.weekEnd,
    people: w.people.size,
    // Labels are zero-padded YYYY-MM-DD, so string order is date order.
    partial: w.weekStart < firstDay || w.weekEnd >= today,
  }));
}

export interface Newcomer {
  /** The `activityKey` this row groups on, as in `activityPeople`. */
  key: string;
  name: string;
  personKey: string;
  anonymous: boolean;
  /** The earliest activity row under the key in the docs given. */
  firstSeen: Date;
  lastSeen: Date;
  /** The most recent signin_done row's provider under the key, if any. */
  provider?: string;
  /** `activityPeople`'s session count over the key's rows in the window. */
  sessions: number;
}

/**
 * "First seen in the last 30 days" (#479): one row per person whose earliest
 * activity row in `docs` is at or after `windowStart`, newest first seen
 * first. The caller passes the whole 30d stream, uncut, so a person with a
 * row in the stream from before the window is left out; "first" is the
 * window's, not the account's age (no users doc is read). Name, last seen
 * and sessions come from `activityPeople` over the rows in the window, so
 * they match the people table. A signin_done row only supplies the
 * provider; it never makes a person a newcomer on its own.
 */
export function newcomers(docs: TelemetryDoc[], windowStart: number): Newcomer[] {
  const earliest = new Map<string, number>();
  const providers = new Map<string, { at: number; provider: string }>();
  for (const doc of docs) {
    const key = activityKey(doc);
    if (!key) continue;
    const t = doc.receivedAt.getTime();
    if (doc.event === 'signin_done') {
      const provider = doc.provider?.trim();
      const prev = providers.get(key);
      if (provider && (!prev || t > prev.at)) providers.set(key, { at: t, provider });
      continue;
    }
    if (!ACTIVITY_EVENTS.has(doc.event)) continue;
    const prev = earliest.get(key);
    if (prev === undefined || t < prev) earliest.set(key, t);
  }

  return activityPeople(docs.filter((d) => d.receivedAt.getTime() >= windowStart))
    .filter((p) => (earliest.get(p.key) ?? -Infinity) >= windowStart)
    .map((p) => ({
      key: p.key,
      name: p.name,
      personKey: p.personKey,
      anonymous: p.anonymous,
      firstSeen: new Date(earliest.get(p.key)!),
      lastSeen: p.lastSeen,
      provider: providers.get(p.key)?.provider,
      sessions: p.sessions,
    }))
    .sort(
      (a, b) =>
        b.firstSeen.getTime() - a.firstSeen.getTime() ||
        a.name.localeCompare(b.name) ||
        a.key.localeCompare(b.key)
    );
}

/** The `days` Pacific calendar-day labels ending on `pacificDay(now)`,
 *  oldest first — the DST-safe enumeration described on `peoplePerDay`,
 *  shared with the person view's `activityPerDay`. */
export function pacificDayLabels(days: number, now: Date): string[] {
  const [nowYear, nowMonth, nowDay] = pacificDay(now).split('-').map(Number);
  const dayLabels: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(nowYear, nowMonth - 1, nowDay - i));
    const label = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    dayLabels.push(label);
  }
  return dayLabels;
}

/**
 * 'iOS app / iPad', 'Web / Mac', or bare 'Web' when the UA classifies as
 * Other. Uses docPlatform (not a raw doc.platform check) so this label
 * agrees with the platform filter: docPlatform falls a rowless-`platform`
 * doc through to 'web' (final review, 2026-09-15) — this used to print
 * 'Unknown platform' for the same rows filterByPlatform puts under Web.
 */
export function platformDeviceLabel(doc: Pick<TelemetryDoc, 'platform' | 'userAgent'>): string {
  const device = classifyDevice(doc.userAgent);
  const platform = docPlatform(doc) === 'ios' ? 'iOS app' : 'Web';
  return device === 'Other' ? platform : `${platform} / ${device}`;
}

/**
 * Classify device type from userAgent string.
 * Order matters: check iPad before Mac (iPadOS can claim 'Macintosh').
 * Check Android before any Linux fallback.
 */
function classifyDevice(userAgent?: string): string {
  if (!userAgent) return 'Other';

  // Check iPad first (can contain 'Macintosh')
  if (userAgent.includes('iPad')) return 'iPad';
  if (userAgent.includes('Macintosh') && userAgent.includes('Mobile')) return 'iPad';

  // Check iPhone
  if (userAgent.includes('iPhone')) return 'iPhone';

  // Check Android before Linux
  if (userAgent.includes('Android')) return 'Android';

  // Check Mac (Macintosh without Mobile)
  if (userAgent.includes('Macintosh')) return 'Mac';

  // Check Windows
  if (userAgent.includes('Windows')) return 'Windows';

  return 'Other';
}

/** The Devices panel's browser buckets (#350). */
export type BrowserLabel = 'Chrome' | 'Edge' | 'Safari' | 'Firefox' | 'Samsung Internet' | 'Other';

/**
 * Classify the browser from the user agent (#350). Order matters, because
 * Chromium browsers all carry a `Chrome/` token and every WebKit browser on
 * iPadOS ends in `Safari/`: Edge (`Edg/` desktop, `EdgA/` Android, `EdgiOS/`
 * iPadOS) and Samsung Internet come before Chrome; Firefox (`Firefox/`,
 * `FxiOS/`) next; Chrome (`Chrome/`, and `CriOS/` for Chrome on iPadOS and
 * iPhone, which is WebKit underneath) before Safari; Safari is what is left
 * when WebKit on an Apple OS has no other claim — that covers the installed
 * home-screen app (Safari standalone) and in-app WKWebViews, whose user
 * agents carry no `Version/` or `Safari/` token at all (review on this PR).
 * No user agent, the iPad app's own `MusicForge/<n>` beacon, scripts, and
 * browsers outside the six (Opera, `OPR/`) are Other — the bucket means the
 * browser, not the engine. Brave and Vivaldi are byte-identical to Chrome
 * and land there; the dead EdgeHTML `Edge/18` would too.
 */
export function classifyBrowser(userAgent?: string): BrowserLabel {
  if (!userAgent) return 'Other';
  if (/\bEdg(A|iOS)?\//.test(userAgent)) return 'Edge';
  if (userAgent.includes('SamsungBrowser/')) return 'Samsung Internet';
  if (userAgent.includes('OPR/')) return 'Other';
  if (userAgent.includes('Firefox/') || userAgent.includes('FxiOS/')) return 'Firefox';
  if (userAgent.includes('Chrome/') || userAgent.includes('CriOS/')) return 'Chrome';
  if (userAgent.includes('AppleWebKit') && /Mac OS X|iPhone|iPad/.test(userAgent)) return 'Safari';
  return 'Other';
}

/**
 * One label per visitor — `uid`, else `anonId`, else the user agent — taken
 * from the visitor's first row in `docs` (the stream is newest first, so
 * that is their MOST RECENT row in the window), then counted per label. A
 * `classify` that returns undefined leaves that visitor out. The Devices
 * panel's three breakdowns (#350) share this so their dedupe cannot drift.
 * Sorted by count descending, ties in first-seen order; or, with `order`,
 * every label in that fixed order, zero counts included, so a two-way split
 * reads the same way every day.
 */
function visitorBreakdown(
  docs: TelemetryDoc[],
  classify: (doc: TelemetryDoc) => string | undefined,
  order?: readonly string[]
): DeviceSlice[] {
  const visitorLabels = new Map<string, string | undefined>();
  for (const doc of docs) {
    if (doc.event === 'signin_done') continue; // #815: a sign-in is no sighting
    const visitorKey = doc.uid ?? doc.anonId ?? doc.userAgent;
    if (!visitorKey) continue;
    if (!visitorLabels.has(visitorKey)) visitorLabels.set(visitorKey, classify(doc));
  }
  const counts = new Map<string, number>();
  for (const label of visitorLabels.values()) {
    if (label !== undefined) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  if (order) return order.map((label) => ({ label, count: counts.get(label) ?? 0 }));
  return Array.from(counts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Break down devices by classification.
 * Dedupes by visitor: one device per unique (uid ?? anonId ?? userAgent).
 * Returns sorted descending by count.
 */
export function deviceBreakdown(docs: TelemetryDoc[]): DeviceSlice[] {
  return visitorBreakdown(docs, (doc) => classifyDevice(doc.userAgent));
}

/**
 * Browsers, one per WEB visitor (#350) — the iPad app has no browser. The
 * same row decides as in `platformBreakdown` (the visitor's most recent),
 * so a visitor whose deciding row is the app is left out here and counted
 * there, and the Browser total always equals the Platform Web count.
 */
export function browserBreakdown(docs: TelemetryDoc[]): DeviceSlice[] {
  return visitorBreakdown(docs, (doc) =>
    docPlatform(doc) === 'web' ? classifyBrowser(doc.userAgent) : undefined
  );
}

/** The two platform labels, in the fixed order the Platform breakdown
 *  lists them — the same words as the Activity panel's toggle. */
export const PLATFORM_LABELS = ['Web', 'iPad app'] as const;

/**
 * Web vs iPad app, one per visitor (#350), from the stored `platform` field
 * with `docPlatform`'s user-agent fallback for rows before 2026-08-29 that
 * have none. Both rows, in the fixed `PLATFORM_LABELS` order, whatever the
 * counts — a zero reads as a zero.
 */
export function platformBreakdown(docs: TelemetryDoc[]): DeviceSlice[] {
  return visitorBreakdown(
    docs,
    (doc) => (docPlatform(doc) === 'ios' ? PLATFORM_LABELS[1] : PLATFORM_LABELS[0]),
    PLATFORM_LABELS
  );
}

export interface BuildFieldRow {
  build: string;
  platform: 'web' | 'ios';
  people: number;
  rows: number;
  lastSeen: Date;
}

/**
 * "Builds in the field" (#547, 2026-09-16): which web/iOS build every beacon
 * in the window came from, so an hour of unattributed rows (no uid, no
 * name — the exact 09-14 rehearsal gap) can at least be pinned to a
 * version. Grouped by (platform, build) via `resolveBuild`; `people` uses
 * the same identity rule as the Activity panel (`activityKey`) — a doc with
 * no identity still counts toward `rows` but not `people`. Newest
 * `lastSeen` first.
 */
export function buildsInField(docs: TelemetryDoc[]): BuildFieldRow[] {
  const byKey = new Map<
    string,
    { build: string; platform: 'web' | 'ios'; people: Set<string>; rows: number; lastSeen: Date }
  >();
  for (const doc of docs) {
    if (doc.event === 'signin_done') continue; // #815: not a beacon from a build in use
    const platform = docPlatform(doc);
    const build = resolveBuild(doc);
    const key = `${platform}:${build}`;
    let row = byKey.get(key);
    if (!row) {
      row = { build, platform, people: new Set(), rows: 0, lastSeen: doc.receivedAt };
      byKey.set(key, row);
    }
    row.rows++;
    if (doc.receivedAt.getTime() > row.lastSeen.getTime()) row.lastSeen = doc.receivedAt;
    const person = activityKey(doc);
    if (person) row.people.add(person);
  }
  return Array.from(byKey.values())
    .map((r) => ({ build: r.build, platform: r.platform, people: r.people.size, rows: r.rows, lastSeen: r.lastSeen }))
    .sort((a, b) => b.lastSeen.getTime() - a.lastSeen.getTime());
}

/**
 * Build a feed of events, newest first.
 * Renders readable text for each event type.
 *
 * pdf_load_failed/pdf_load_retried (#363) are excluded — they're failure
 * diagnostics with their own panels (pdfFailureRows / pdfLatencyRows), not
 * visitor activity, and this feed has no readable rendering for them (they'd
 * otherwise fall through to the raw event-name branch below).
 */
export function buildFeed(docs: TelemetryDoc[], limit?: number): FeedRow[] {
  const rows: FeedRow[] = docs
    .filter((doc) => doc.event !== 'pdf_load_failed' && doc.event !== 'pdf_load_retried' && doc.event !== 'pdf_load_ok' && doc.event !== 'signin_done')
    .map(doc => {
      let text = '';
      if (doc.event === 'song_open' && doc.songTitle) {
        text = doc.displayName
          ? `${doc.displayName} opened "${doc.songTitle}"`
          : `Opened "${doc.songTitle}"`;
      } else if (doc.event === 'band_join' && doc.bandCode) {
        text = doc.displayName
          ? `${doc.displayName} joined ${doc.bandCode}`
          : `Joined ${doc.bandCode}`;
      } else if (doc.event === 'page_view' && doc.path) {
        text = `Viewed ${doc.path}`;
      } else if (doc.event === 'groove_lead') {
        const song = doc.songTitle ? ` "${doc.songTitle}"` : '';
        text = doc.displayName
          ? `${doc.displayName} started leading${song}`
          : `Started leading${song}`;
      } else if (doc.event === 'groove_follow') {
        text = doc.displayName
          ? `${doc.displayName} joined a Groove Sync session`
          : 'Joined a Groove Sync session';
      } else if (doc.event === 'join_cta') {
        text = 'Tapped join';
      } else if (doc.event === 'app_open') {
        text = doc.displayName ? `${doc.displayName} opened the app` : 'Opened the app';
      } else {
        text = doc.event;
      }
      const name = doc.displayName;
      const personKey = personKeyFor(doc);
      if (name && personKey && text.startsWith(`${name} `)) {
        return { at: doc.receivedAt, text, name, personKey };
      }
      return { at: doc.receivedAt, text };
    });

  // Sort newest first (descending by date)
  rows.sort((a, b) => b.at.getTime() - a.at.getTime());

  if (limit !== undefined) {
    return rows.slice(0, limit);
  }
  return rows;
}

/**
 * Get top songs by open count.
 */
export function topSongs(
  docs: TelemetryDoc[],
  limit?: number
): { title: string; opens: number }[] {
  const songCounts = new Map<string, number>();

  for (const doc of docs) {
    if (doc.event === 'song_open' && doc.songTitle) {
      songCounts.set(doc.songTitle, (songCounts.get(doc.songTitle) ?? 0) + 1);
    }
  }

  const result = Array.from(songCounts.entries())
    .map(([title, opens]) => ({ title, opens }))
    .sort((a, b) => b.opens - a.opens);

  if (limit !== undefined) {
    return result.slice(0, limit);
  }
  return result;
}

/**
 * Identity chip label for a client error card (#358).
 *
 * clientErrors docs may carry `uid` (server-verified via the Firebase ID
 * token at capture time), `claimedUid` (a client-supplied uid the server
 * couldn't verify — renamed on the backend so it's never confused with a
 * real identity, see app.py's sanitize_client_error), both, or neither.
 * uid wins when both are present. The operator view resolves verified UIDs
 * through the admin endpoint first; this helper is the fallback for missing
 * names or client-claimed UIDs, which must never be treated as verified.
 */
export function errorIdentityLabel(uid?: string, claimedUid?: string): string {
  const id = uid ?? claimedUid;
  return id ? id.slice(0, 8) : 'anonymous';
}

/**
 * Format a date as 'YYYY-MM-DD' in America/Los_Angeles timezone.
 * Uses Intl.DateTimeFormat to handle the Pacific timezone correctly.
 *
 * The formatter is hoisted to module scope rather than constructed per call
 * (final review, 2026-09-15): `activityPeople` and `peoplePerDay` call this
 * once per doc, and at telemetry volume (up to TELEMETRY_LIMIT/WEEK_LIMIT
 * docs, re-run on every 60s tick) a per-call `new Intl.DateTimeFormat` measured
 * 762ms vs 14ms hoisted.
 */
const PACIFIC_DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function pacificDay(d: Date): string {
  return PACIFIC_DAY_FORMATTER.format(d);
}

/**
 * Bucket telemetry docs by hour in Pacific timezone.
 * Returns array of {hourLabel, count} sorted chronologically.
 */
export function bucketByHourPacific(
  docs: TelemetryDoc[]
): { hourLabel: string; count: number }[] {
  const hourBuckets = new Map<string, number>();

  // Hoist formatter construction out of loop for performance
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23', // Use h23 for 00-23 format (not hour12, which renders midnight as "24" on prior day)
  });

  for (const doc of docs) {
    const parts = formatter.formatToParts(doc.receivedAt);
    const year = parts.find(p => p.type === 'year')?.value;
    const month = parts.find(p => p.type === 'month')?.value;
    const day = parts.find(p => p.type === 'day')?.value;
    const hour = parts.find(p => p.type === 'hour')?.value;

    if (year && month && day && hour) {
      const hourLabel = `${year}-${month}-${day} ${hour}:00`;
      hourBuckets.set(hourLabel, (hourBuckets.get(hourLabel) ?? 0) + 1);
    }
  }

  // Convert to array and sort chronologically
  const result = Array.from(hourBuckets.entries())
    .map(([hourLabel, count]) => ({ hourLabel, count }))
    .sort((a, b) => a.hourLabel.localeCompare(b.hourLabel));

  return result;
}

// --- Groove Sync sessions (#542) ------------------------------------------

export interface GrooveSessionRow {
  /** `${groupId}:${lead receivedAt ms}:${ordinal}` — stable render key,
   *  unique even when two leads in one group share a millisecond. */
  key: string;
  /** The leader's groove_lead receivedAt (session start). */
  at: Date;
  /** Leader label — see `groovePersonLabel`. */
  leader: string;
  /** bandCode when the lead carried one, else a short groupId, else '—'.
   *  Band NAME is not in telemetry rows, and as of 2026-09-16 neither web
   *  nor iOS sends bandCode on groove beacons, so this is the groupId
   *  prefix in practice; the bandCode branch is for rows that do carry it.
   *  Since #547 this is the FALLBACK label: `grooveBandCell` shows the
   *  band's name once the dashboard's `groups` lookup has resolved it. */
  band: string;
  /** The lead's groupId (trimmed), for the `groups` lookup (#547). */
  groupId?: string;
  /** The lead's bandCode (trimmed), kept for the band cell's tooltip. */
  bandCode?: string;
  /** `docPlatform(lead)` — an iPad-app lead never carries a songTitle (the
   *  retired iOS app's groove_lead beacon had none), so the table
   *  explains its empty First song cell (#547). */
  leadPlatform: 'web' | 'ios';
  /** songTitle on the groove_lead — the first song of the session. */
  firstSong?: string;
  /** Distinct followers paired to this lead, in first-seen order. */
  participants: string[];
  /** `personKeyFor(lead)` — the person view's key for the leader (#542);
   *  undefined when the lead carried no identity at all. */
  leaderKey?: string;
  /** Parallel to `participants`: `personKeyFor(follow)` per follower,
   *  undefined for the collapsed 'Unknown' entry. */
  participantKeys: (string | undefined)[];
}

/** Person key for deduping followers: uid, else anonId, else displayName.
 *  Undefined when a row carries none of the three. */
function groovePersonKey(doc: Pick<TelemetryDoc, 'uid' | 'anonId' | 'displayName'>): string | undefined {
  return doc.uid?.trim() || doc.anonId?.trim() || doc.displayName?.trim() || undefined;
}

/**
 * Display label for a leader or follower row. `enrichTelemetryNames` has
 * already copied resolved names onto `displayName` for web rows that carry a
 * uid, so a missing name here means either an unresolved uid (lookup failed
 * or still in flight) or a signed-out device — never print the raw uid or
 * anonId, only a prefix, matching activityPeople / errorIdentityLabel.
 */
export function groovePersonLabel(doc: Pick<TelemetryDoc, 'uid' | 'anonId' | 'displayName'>): string {
  const name = doc.displayName?.trim();
  if (name) return name;
  const uid = doc.uid?.trim();
  if (uid) return `User ${uid.slice(0, 8)}`;
  const anonId = doc.anonId?.trim();
  if (anonId) return `Device ${anonId.slice(0, 8)}`;
  return 'Unknown';
}

/** The uid a groove_lead was sent under: `leaderId` (both clients send it
 *  since 2026-08-31), else the row's own uid for older rows. */
function leadIdentity(lead: Pick<TelemetryDoc, 'leaderId' | 'uid'>): string | undefined {
  return lead.leaderId?.trim() || lead.uid?.trim() || undefined;
}

/** Last session in an ascending list whose start is at or before `t`. */
function latestAtOrBefore(sessions: GrooveSessionRow[], t: number): GrooveSessionRow | undefined {
  let target: GrooveSessionRow | undefined;
  for (const s of sessions) {
    if (s.at.getTime() <= t) target = s;
    else break;
  }
  return target;
}

/**
 * One row per groove_lead, newest first, with the followers paired to it.
 *
 * Pairing rule: a groove_follow belongs to the most recent groove_lead in
 * the SAME groupId by the SAME leader (the follow's `leaderId` against the
 * lead's `leaderId`, else its uid) whose receivedAt is <= the follow's —
 * i.e. the window from that lead up to (but excluding) that leader's next
 * lead in the group, or the end of the docs. Groups can have concurrent
 * leaders (the 2026-08-31 multi-leader change is why `leaderId` exists), so
 * another leader's lead in the same group does NOT end this window. A new
 * lead by the same leader is a new session, even for the same song.
 *
 * Fallback for follows with no `leaderId` (rows from before 2026-08-31),
 * or naming a leader with no lead in the docs: the most recent lead in the
 * group by anyone at or before the follow. Better than dropping a follow
 * whose leader is known to the group, and exact whenever only one person
 * leads the group at a time.
 *
 * Dropped, by design: follows with no groupId, follows in a group that has
 * no lead in the docs, and follows received before the group's first lead.
 * Because the caller cuts the window first, that last case includes a
 * session whose lead fell out of the 48h window while its follows did not —
 * the row would have no leader, so it is not shown rather than shown blank.
 * A lead with no groupId still gets a row (band '—', no participants).
 *
 * Participants are deduped per person (`groovePersonKey`: uid, else anonId,
 * else displayName); rows carrying none of the three collapse into a single
 * 'Unknown' entry. Order within a row is first-seen.
 */
export function grooveSessions(docs: TelemetryDoc[]): GrooveSessionRow[] {
  /** groupId → sessions, ascending by start. */
  const byGroup = new Map<string, GrooveSessionRow[]>();
  /** `${groupId}\n${leader}` → that leader's sessions in the group, ascending. */
  const byGroupLeader = new Map<string, GrooveSessionRow[]>();
  const rows: GrooveSessionRow[] = [];
  /** Person keys already listed per row — kept off the row so the returned
   *  shape is exactly GrooveSessionRow. */
  const seen = new Map<GrooveSessionRow, Set<string>>();

  const leads = docs
    .filter((d) => d.event === 'groove_lead')
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());

  leads.forEach((lead, i) => {
    const groupId = lead.groupId?.trim();
    const bandCode = lead.bandCode?.trim();
    const session: GrooveSessionRow = {
      key: `${groupId ?? ''}:${lead.receivedAt.getTime()}:${i}`,
      at: lead.receivedAt,
      leader: groovePersonLabel(lead),
      band: bandCode || (groupId ? `Group ${groupId.slice(0, 8)}` : '—'),
      groupId,
      bandCode,
      leadPlatform: docPlatform(lead),
      firstSong: lead.songTitle?.trim() || undefined,
      participants: [],
      leaderKey: personKeyFor(lead),
      participantKeys: [],
    };
    rows.push(session);
    seen.set(session, new Set());
    if (!groupId) return;
    const list = byGroup.get(groupId) ?? [];
    list.push(session);
    byGroup.set(groupId, list);
    const leader = leadIdentity(lead);
    if (leader) {
      const k = `${groupId}\n${leader}`;
      const perLeader = byGroupLeader.get(k) ?? [];
      perLeader.push(session);
      byGroupLeader.set(k, perLeader);
    }
  });

  const follows = docs
    .filter((d) => d.event === 'groove_follow')
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());

  for (const follow of follows) {
    const groupId = follow.groupId?.trim();
    if (!groupId) continue;
    const t = follow.receivedAt.getTime();
    const leaderId = follow.leaderId?.trim();
    const perLeader = leaderId ? byGroupLeader.get(`${groupId}\n${leaderId}`) : undefined;
    const target = perLeader
      ? latestAtOrBefore(perLeader, t)
      : latestAtOrBefore(byGroup.get(groupId) ?? [], t);
    if (!target) continue;
    const personKey = groovePersonKey(follow) ?? 'unknown';
    const listed = seen.get(target)!;
    if (listed.has(personKey)) continue;
    listed.add(personKey);
    target.participants.push(groovePersonLabel(follow));
    target.participantKeys.push(personKeyFor(follow));
  }

  return rows.sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** Band names by groupId, as `useGroupNames` resolves them (#547): the
 *  band's `name`, or `null` when the `groups/{id}` doc no longer exists. An
 *  id that is absent is still being looked up, or the lookup failed. */
export type GroupNames = Record<string, string | null>;

export interface GrooveBandCell {
  /** 'name' once the lookup resolved it, 'deleted' when the group is gone,
   *  'fallback' (code or short id, drawn in mono) otherwise. */
  kind: 'name' | 'deleted' | 'fallback';
  /** What the Band cell prints. */
  label: string;
  /** Secondary text after the label — the short id of a deleted band. */
  secondary: string | undefined;
  /** The cell's tooltip: the full groupId (and code), never shown inline. */
  title: string | undefined;
}

/**
 * The Groove Sync table's Band cell (#547). The band's name once the lookup
 * has it, with the id (and the row's bandCode, when it carried one) kept
 * in the tooltip; "Deleted band" plus the short id when the group is gone;
 * the row's fallback `band` label (code, else short id) while the lookup is
 * pending or failed; a lead with no groupId keeps its em dash.
 */
export function grooveBandCell(row: Pick<GrooveSessionRow, 'band' | 'groupId' | 'bandCode'>, groups: GroupNames): GrooveBandCell {
  const { groupId, bandCode } = row;
  if (!groupId) return { kind: 'fallback', label: row.band, secondary: undefined, title: undefined };
  const id = `Band id ${groupId}`;
  const resolved = groups[groupId];
  if (resolved === null) {
    return { kind: 'deleted', label: DASHBOARD_COPY.deletedBand, secondary: groupId.slice(0, 8), title: `${id} — no longer exists` };
  }
  if (resolved) {
    return { kind: 'name', label: resolved, secondary: undefined, title: bandCode ? `${id} · code ${bandCode}` : id };
  }
  return { kind: 'fallback', label: row.band, secondary: undefined, title: id };
}

// --- Person view (#542, PR c) ----------------------------------------------
//
// The person view is its own route, `/dashboard/person/:key`, and merges the
// iPad app's rows with the web rows for one person. The two never share an
// identifier — iPad rows carry `displayName` + `anonId` and no uid; web rows
// carry a verified uid (since #519) and no name, resolved to a name by the
// dashboard's identities lookup (`enrichTelemetryNames`). So the merge is by
// RESOLVED DISPLAY NAME, and the route key encodes which identity it is:
//
//   name:<display name>   the person's resolved name — the merged view
//   uid:<uid>             a web account whose name has not resolved
//   anon:<anonId>         a signed-out browser/device
//
// The prefix keeps a name that happens to look like a uid from ever being
// read as one. The key goes into the URL through `personPath`
// (encodeURIComponent, so spaces, slashes and colons survive a route param)
// and comes back out of `useParams` already decoded. Two people sharing a
// display name merge into one view — accepted (ruling 3 on #542), and the
// view says "matched by name" whenever more than one underlying identity
// (uid or anonId) is behind a name key.

export const PERSON_ROUTE_PATH = '/dashboard/person/:key';

/**
 * The person view's key for a row: `name:` from the (resolved) display name,
 * else `uid:`, else `anon:`, each trimmed; undefined when a row carries none.
 * Name FIRST — the same order as `activityKey` — because the
 * name is the only identifier the two platforms can share (see above).
 */
export function personKeyFor(
  doc: Pick<TelemetryDoc, 'uid' | 'displayName' | 'anonId'>
): string | undefined {
  const name = doc.displayName?.trim();
  if (name) return `name:${name}`;
  const uid = doc.uid?.trim();
  if (uid) return `uid:${uid}`;
  const anonId = doc.anonId?.trim();
  if (anonId) return `anon:${anonId}`;
  return undefined;
}

/** Route for a person key — the key URL-encoded once. */
export function personPath(key: string): string {
  return `/dashboard/person/${encodeURIComponent(key)}`;
}

/** Heading label for a key. Prefix labels for uid/anon keys, matching
 *  groovePersonLabel — a raw uid or anonId never reaches the UI. */
export function personLabel(key: string): string {
  if (key.startsWith('name:')) return key.slice('name:'.length) || 'Unknown';
  if (key.startsWith('uid:')) return `User ${key.slice('uid:'.length, 'uid:'.length + 8)}`;
  if (key.startsWith('anon:')) return `Device ${key.slice('anon:'.length, 'anon:'.length + 8)}`;
  return 'Unknown';
}

/**
 * A `uid:` key whose uid the identities lookup has since resolved becomes the
 * `name:` key — the merge rule applied to a link that was minted before the
 * name was known. Any other key is returned unchanged.
 */
export function resolvePersonKey(key: string, names: Record<string, string>): string {
  if (!key.startsWith('uid:')) return key;
  const name = names[key.slice('uid:'.length)]?.trim();
  return name ? `name:${name}` : key;
}

export interface MergedPersonRows {
  /** Every doc (any event) whose `personKeyFor` is the key, input order. */
  docs: TelemetryDoc[];
  /** True when a `name:` key gathered more than one underlying identity
   *  (distinct uid-or-anonId) — the "matched by name" badge. */
  matchedByName: boolean;
  /** Distinct underlying identities (uid, else anonId) behind the rows. */
  identities: number;
}

/**
 * The rows behind one person key — see the section comment for the merge
 * rule. Docs must already be name-enriched (`enrichTelemetryNames`) for web
 * rows to land under a `name:` key. Keeps every event type: the person view
 * shows groove and pdf diagnostics too, not only activity.
 */
export function mergePersonRows(docs: TelemetryDoc[], key: string): MergedPersonRows {
  // A signin_done row (#815) supplies the newcomers list's provider only.
  const matched = docs.filter((d) => d.event !== 'signin_done' && personKeyFor(d) === key);
  const identities = new Set<string>();
  for (const d of matched) {
    const id = d.uid?.trim() || d.anonId?.trim();
    if (id) identities.add(id);
  }
  return {
    docs: matched,
    matchedByName: key.startsWith('name:') && identities.size > 1,
    identities: identities.size,
  };
}

export interface PersonDeviceRow {
  /** `platformDeviceLabel` — 'iOS app / iPad', 'Web / Mac', 'Web'. */
  label: string;
  /** Every event under the label, diagnostics included. */
  events: number;
  lastSeen: Date;
  /** Distinct builds seen on this device (#547, 2026-09-16) — `resolveBuild`
   *  per doc, deduped, 'unknown' sorted last. Empty only when `docs` is. */
  builds: string[];
}

/** Devices and platforms for one person: most events first, then by label. */
export function personDevices(docs: TelemetryDoc[]): PersonDeviceRow[] {
  const byLabel = new Map<string, { events: number; lastSeen: Date; builds: Set<string> }>();
  for (const d of docs) {
    const label = platformDeviceLabel(d);
    const build = resolveBuild(d);
    const row = byLabel.get(label);
    if (!row) {
      byLabel.set(label, { events: 1, lastSeen: d.receivedAt, builds: new Set([build]) });
    } else {
      row.events++;
      if (d.receivedAt.getTime() > row.lastSeen.getTime()) row.lastSeen = d.receivedAt;
      row.builds.add(build);
    }
  }
  return Array.from(byLabel.entries())
    .map(([label, r]) => ({
      label,
      events: r.events,
      lastSeen: r.lastSeen,
      builds: Array.from(r.builds).sort((a, b) =>
        a === 'unknown' ? 1 : b === 'unknown' ? -1 : a.localeCompare(b)
      ),
    }))
    .sort((a, b) => b.events - a.events || a.label.localeCompare(b.label));
}

/**
 * Activity events per Pacific calendar day for the person's strip — the
 * same day enumeration as `peoplePerDay` (`pacificDayLabels`), counting
 * `page_view` / `app_open` / `song_open` docs rather than distinct people.
 */
export function activityPerDay(
  docs: TelemetryDoc[],
  days: number,
  now: Date
): { day: string; count: number }[] {
  const dayLabels = pacificDayLabels(days, now);
  const counts = new Map<string, number>(dayLabels.map((day) => [day, 0]));
  for (const d of docs) {
    if (!ACTIVITY_EVENTS.has(d.event)) continue;
    const day = pacificDay(d.receivedAt);
    const n = counts.get(day);
    if (n !== undefined) counts.set(day, n + 1);
  }
  return dayLabels.map((day) => ({ day, count: counts.get(day) ?? 0 }));
}

export interface PersonSession {
  start: Date;
  end: Date;
  /** Activity docs in the session. */
  events: number;
  songOpens: number;
  /** Distinct song titles opened, first-seen order. */
  songs: string[];
  /** Distinct `platformDeviceLabel`s, first-seen order. */
  platforms: string[];
}

/**
 * The person's sessions, newest first: activity docs sorted ascending, a gap
 * strictly greater than SESSION_GAP_MS starting a new one — the rule behind
 * `ActivityPerson.sessions`, so the count here matches the people list.
 */
export function personSessions(docs: TelemetryDoc[]): PersonSession[] {
  const activity = docs
    .filter((d) => ACTIVITY_EVENTS.has(d.event))
    .sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
  const sessions: PersonSession[] = [];
  let current: PersonSession | undefined;
  for (const d of activity) {
    if (!current || d.receivedAt.getTime() - current.end.getTime() > SESSION_GAP_MS) {
      current = { start: d.receivedAt, end: d.receivedAt, events: 0, songOpens: 0, songs: [], platforms: [] };
      sessions.push(current);
    }
    current.end = d.receivedAt;
    current.events++;
    if (d.event === 'song_open') {
      current.songOpens++;
      const title = d.songTitle?.trim();
      if (title && !current.songs.includes(title)) current.songs.push(title);
    }
    const label = platformDeviceLabel(d);
    if (!current.platforms.includes(label)) current.platforms.push(label);
  }
  return sessions.reverse();
}

export interface PersonSongRow {
  title: string;
  opens: number;
  /** Distinct concertKey values seen on the opens, first-seen order. */
  keys: string[];
  lastOpened: Date;
  /** pdf_load_ok rows for the title with a numeric `ms`, any source. */
  loads: number;
  /** Median of those loads' total wait; undefined with no loads. */
  p50Ms: number | undefined;
}

/**
 * Songs the person opened, most opens first (ties: most recent open), with
 * the keys they were opened in and the load times reported for the title.
 * Load rows for a title with no song_open are not listed — a prefetch of a
 * chart nobody looked at is not a song the person opened.
 */
export function personSongs(docs: TelemetryDoc[]): PersonSongRow[] {
  const byTitle = new Map<string, PersonSongRow>();
  for (const d of docs) {
    if (d.event !== 'song_open') continue;
    const title = d.songTitle?.trim();
    if (!title) continue;
    const key = d.concertKey?.trim();
    const row = byTitle.get(title);
    if (!row) {
      byTitle.set(title, { title, opens: 1, keys: key ? [key] : [], lastOpened: d.receivedAt, loads: 0, p50Ms: undefined });
    } else {
      row.opens++;
      if (key && !row.keys.includes(key)) row.keys.push(key);
      if (d.receivedAt.getTime() > row.lastOpened.getTime()) row.lastOpened = d.receivedAt;
    }
  }
  const loads = new Map<string, number[]>();
  for (const d of docs) {
    if (d.event !== 'pdf_load_ok') continue;
    const title = d.songTitle?.trim();
    if (!title || !byTitle.has(title)) continue;
    const ms = beaconMs(d.ms);
    if (ms === undefined) continue;
    const list = loads.get(title) ?? [];
    list.push(ms);
    loads.set(title, list);
  }
  for (const [title, list] of loads) {
    const row = byTitle.get(title)!;
    row.loads = list.length;
    row.p50Ms = percentile([...list].sort((a, b) => a - b), 50);
  }
  return Array.from(byTitle.values()).sort(
    (a, b) => b.opens - a.opens || b.lastOpened.getTime() - a.lastOpened.getTime() || a.title.localeCompare(b.title)
  );
}

/**
 * Groove Sync sessions the person led and joined. Runs `grooveSessions` over
 * the WHOLE window (not the person's rows — a follow pairs to someone else's
 * lead) and picks rows by `leaderKey` / `participantKeys`.
 */
export function personGrooveSessions(
  allDocs: TelemetryDoc[],
  key: string
): { led: GrooveSessionRow[]; joined: GrooveSessionRow[] } {
  const rows = grooveSessions(allDocs);
  return {
    led: rows.filter((r) => r.leaderKey === key),
    joined: rows.filter((r) => r.participantKeys.includes(key)),
  };
}

/** A person chip on a grouped error / PDF failure: `key` links into the
 *  person view when the row carries an identity the view can key on. */
export interface PersonRef {
  key: string | undefined;
  label: string;
}

export interface ClientErrorGroup {
  /** `${message}\n${source ?? ''}` — the grouping key. */
  key: string;
  message: string;
  source?: string;
  count: number;
  latest: Date;
  /** Distinct reporters, first-seen order. */
  people: PersonRef[];
  /** Distinct `platformDeviceLabel`s, first-seen order. */
  devices: string[];
  /** Distinct page paths from `url` (pathname only), first-seen order. */
  pages: string[];
}

/** `https://www.musicforge.org/setlist/abc?x=1` → `/setlist/abc`; a
 *  relative or unparseable url is kept as-is. */
export function errorPage(url: string | undefined): string | undefined {
  const trimmed = url?.trim();
  if (!trimmed) return undefined;
  try {
    return new URL(trimmed).pathname;
  } catch {
    return trimmed;
  }
}

function pushDistinct<T>(list: T[], value: T | undefined, seen: (v: T) => boolean): void {
  if (value !== undefined && !seen(value)) list.push(value);
}

/**
 * Client errors grouped by message + source, newest group first (#542).
 * Who: the resolved name (linking by `name:`), else the verified uid prefix
 * (linking by `uid:`), else `errorIdentityLabel`'s claimed-uid prefix or
 * 'anonymous' with no link — a client-claimed uid is never an identity.
 */
export function groupClientErrors(
  errors: ClientErrorDoc[],
  names: Record<string, string>
): ClientErrorGroup[] {
  const groups = new Map<string, ClientErrorGroup>();
  const sorted = [...errors].sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
  for (const e of sorted) {
    const key = `${e.message}\n${e.source ?? ''}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, message: e.message, source: e.source, count: 0, latest: e.receivedAt, people: [], devices: [], pages: [] };
      groups.set(key, g);
    }
    g.count++;
    if (e.receivedAt.getTime() > g.latest.getTime()) g.latest = e.receivedAt;
    const uid = e.uid?.trim();
    const name = uid ? names[uid]?.trim() : undefined;
    const person: PersonRef = {
      key: personKeyFor({ uid, displayName: name }),
      label: name || errorIdentityLabel(uid, e.claimedUid),
    };
    pushDistinct(g.people, person, (p) => g!.people.some((q) => q.key === p.key && q.label === p.label));
    if (e.userAgent) {
      pushDistinct(g.devices, platformDeviceLabel({ platform: e.platform, userAgent: e.userAgent }), (v) => g!.devices.includes(v));
    }
    pushDistinct(g.pages, errorPage(e.url), (v) => g!.pages.includes(v));
  }
  return Array.from(groups.values()).sort((a, b) => b.latest.getTime() - a.latest.getTime());
}

export interface PdfFailureGroup {
  /** `${songTitle}\n${label}` — the grouping key. */
  key: string;
  songTitle: string;
  /** `pdfFailureLabel` — "HTTP 500", "timed out", … */
  label: string;
  count: number;
  latest: Date;
  /** The latest row's `ms`, when numeric. */
  ms: number | undefined;
  /** Distinct `source` values, first-seen (newest) order. */
  sources: string[];
  /** Distinct people, newest first — `groovePersonLabel` labels, never a raw id. */
  people: PersonRef[];
  /** Distinct `platformDeviceLabel`s, newest first. */
  devices: string[];
}

/**
 * pdf_load_failed rows grouped by song + failure label, newest group first
 * (#542). Rows should be name-enriched so web reporters show by name.
 */
export function groupPdfFailures(docs: TelemetryDoc[]): PdfFailureGroup[] {
  const groups = new Map<string, PdfFailureGroup>();
  const failed = docs
    .filter((d) => d.event === 'pdf_load_failed')
    .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
  for (const d of failed) {
    // One-row call: the same title/label/ms shaping as the flat panel, with
    // the source doc kept alongside for identity and device.
    const row = pdfFailureRows([d])[0];
    const key = `${row.songTitle}\n${row.label}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, songTitle: row.songTitle, label: row.label, count: 0, latest: row.at, ms: row.ms, sources: [], people: [], devices: [] };
      groups.set(key, g);
    }
    g.count++;
    if (row.at.getTime() > g.latest.getTime()) {
      g.latest = row.at;
      g.ms = row.ms;
    }
    pushDistinct(g.sources, row.source, (v) => g!.sources.includes(v));
    const person: PersonRef = { key: personKeyFor(d), label: groovePersonLabel(d) };
    pushDistinct(g.people, person, (p) => g!.people.some((q) => q.key === p.key && q.label === p.label));
    pushDistinct(g.devices, platformDeviceLabel(d), (v) => g!.devices.includes(v));
  }
  return Array.from(groups.values()).sort((a, b) => b.latest.getTime() - a.latest.getTime());
}
