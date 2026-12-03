import { choiceClasses } from '@/components/ui/choiceClasses';
// Usage dashboard: live activity and operational diagnostics.
import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import {
  attributeByDevice,
  enrichTelemetryNames,
  bucketByHourPacific,
  buildFeed,
  computeActivity,
  activityPeople,
  browserBreakdown,
  deviceBreakdown,
  buildsInField,
  filterByPlatform,
  grooveSyncCounts,
  grooveSessions,
  keepActivity,
  groupClientErrors,
  groupPdfFailures,
  newcomers,
  peoplePerDay,
  peoplePerWeek,
  pdfFailureRows,
  pdfLatencyRows,
  personPath,
  platformBreakdown,
  formatMs,
  topSongs,
  type PdfLatencyRow,
  type PlatformFilter,
} from './usageDashboardLogic';
import {
  DASHBOARD_COPY,
  DRILL_DOWN_COPY,
  RENDER_PANEL_COPY,
  DAY_MS,
  WEEK_DAYS,
  WEEK_LIMIT,
  WEEK_MS,
  isDashboardViewer,
  pacificTime,
  stampFormatter,
} from './dashboardShared';
import {
  DayStrip,
  EmptyNote,
  ErrorGroupList,
  GrooveSessionsTable,
  NewcomersTable,
  NotAvailable,
  Panel,
  PdfFailureGroupList,
  PeoplePerWeekTable,
  RenderOnDeviceBody,
  StreamError,
} from './DashboardPanels';
import { DeviceRenderAccounts } from './DeviceRenderAccounts';
import { renderOnDevice } from './renderOnDeviceDashboardLogic';
import { ErrorsCopyControl } from './ErrorsCopyControl';
import { LatencyBucketBlock, PersonDetailBlock } from './DashboardDrillDown';
import {
  useClientErrorStream,
  useDisplayNames,
  useGroupNames,
  useMinuteTick,
  useTelemetryStream,
} from './useDashboardStreams';

const WINDOW_HOURS = 48;
const WINDOW_MS = WINDOW_HOURS * 60 * 60 * 1000;
const TELEMETRY_LIMIT = 2000;
const ERROR_LIMIT = 20;
const PDF_FAILURE_LIMIT = 20;
const FEED_LIMIT = 40;
const TOP_SONGS_LIMIT = 8;
/** Hover explainer for "Builds in the field" — Nico found the bare table hard
 *  to read (2026-09-17). */
const BUILDS_HINT = [
  `Which version of MusicForge people were running in the last ${WINDOW_HOURS} hours, one row per version.`,
  '',
  'Web · abc1234@2026-09-17T03:22 = the web deploy made from commit abc1234 at that time (UTC).',
  'iOS · 94 = TestFlight build 94.',
  'unknown = activity from before builds were recorded, or an iPad app version that could not be read.',
  '',
  'People: how many different people were seen on that version.',
  'Rows: how many events (page views, song opens, …) it sent.',
  'Last seen: the most recent of those events.',
  '',
  'More than one Web row usually means someone still has an old tab or home-screen app open.',
].join('\n');
/** Widest hour axis we will draw — a rolling two-day window at one column per hour. */
const MAX_HOUR_COLUMNS = 48;
/** Activity panel platform toggle (#479) — applies only to the Activity
 *  panel's own inputs; everything else on the page stays unfiltered. */
const PLATFORM_FILTERS: { value: PlatformFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'web', label: 'Web' },
  { value: 'ios', label: 'iPad app' },
];

/** `2026-08-30 18:00` → `6 PM`. Label only; the bucketing was already done in
 *  Pacific by usageDashboardLogic. */
function shortHourLabel(hourLabel: string): string {
  const hour = Number(hourLabel.slice(11, 13));
  if (Number.isNaN(hour)) return '';
  if (hour === 0) return '12 AM';
  if (hour === 12) return '12 PM';
  return hour < 12 ? `${hour} AM` : `${hour - 12} PM`;
}

/** `2026-08-30 18:00` → `Sat 6 PM` — used in the per-column hover tooltip,
 *  where the day matters because the window spans two of them. */
function longHourLabel(hourLabel: string): string {
  return `${hourLabel.slice(0, 10)} · ${shortHourLabel(hourLabel)}`;
}

/**
 * `bucketByHourPacific` returns only hours that saw events. Drawing those
 * side by side would compress a quiet night into nothing and misstate the
 * shape, so re-expand the range into a continuous hourly axis.
 *
 * The labels are nominal wall-clock stamps, so stepping them by one hour is
 * a nominal wall-clock axis. A repeated fall-back hour shares one bucket;
 * a skipped spring-forward hour is shown as a zero.
 */
function fillHourGaps(
  buckets: { hourLabel: string; count: number }[]
): { hourLabel: string; count: number }[] {
  if (buckets.length === 0) return [];

  const toNominalMs = (label: string): number =>
    Date.UTC(
      Number(label.slice(0, 4)),
      Number(label.slice(5, 7)) - 1,
      Number(label.slice(8, 10)),
      Number(label.slice(11, 13))
    );

  const toLabel = (ms: number): string => {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    return (
      `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
      ` ${pad(d.getUTCHours())}:00`
    );
  };

  const counts = new Map(buckets.map((b) => [b.hourLabel, b.count]));
  const start = toNominalMs(buckets[0].hourLabel);
  const end = toNominalMs(buckets[buckets.length - 1].hourLabel);
  if (Number.isNaN(start) || Number.isNaN(end)) return buckets;

  const filled: { hourLabel: string; count: number }[] = [];
  for (let ms = start; ms <= end; ms += 3600000) {
    const label = toLabel(ms);
    filled.push({ hourLabel: label, count: counts.get(label) ?? 0 });
  }
  return filled.slice(-MAX_HOUR_COLUMNS);
}

// --- Small presentational pieces ------------------------------------------

function StatTile({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="bg-surface border-2 border-line rounded-none p-4 flex flex-col gap-1">
      <div className="text-[11px] font-medium text-ink-muted uppercase tracking-wider">
        {label}
      </div>
      {/* Proportional figures: a large standalone value looks loose in tabular-nums. */}
      <div className="text-3xl font-bold text-ink-strong leading-none">
        {value.toLocaleString()}
      </div>
      {note && <div className="text-[11px] text-ink-muted">{note}</div>}
    </div>
  );
}

/** The small uppercase heading over one breakdown list in the Devices
 *  panel (#350) — DayStrip's label style, as an h3 under the panel's h2 so
 *  the three lists have structure for a screen reader. */
function BreakdownLabel({ children }: { children: React.ReactNode }) {
  return <h3 className="text-[11px] font-normal text-ink-muted uppercase tracking-wider">{children}</h3>;
}

/** Horizontal bar row: label · mark · value at the tip. Single accent hue;
 *  the value is always printed, so the mark never has to carry the number. */
function BarRow({
  label,
  value,
  max,
  labelWidth = 'w-32',
}: {
  label: string;
  value: number;
  max: number;
  labelWidth?: string;
}) {
  const pct = max > 0 ? Math.min(Math.max((value / max) * 100, 1.5), 100) : 0;
  return (
    <div className="flex items-center gap-3" data-testid="bar-row">
      <div className={`${labelWidth} shrink-0 text-xs text-ink truncate`} title={label}>
        {label}
      </div>
      <div className="flex-1 h-2.5 min-w-0">
        <div
          className="h-full bg-accent-strong rounded-r-[4px]"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="w-10 shrink-0 text-xs font-semibold text-ink-strong text-right tabular-nums">
        {value.toLocaleString()}
      </div>
    </div>
  );
}

// --- The dashboard ---------------------------------------------------------

export function UsageDashboard() {
  const { user } = useAuth();
  const allowed = isDashboardViewer(user?.uid);

  /** Activity panel's "Show people" list — local, default hidden. */
  const [showPeople, setShowPeople] = useState(false);
  /** Activity panel platform toggle (#479) — filters ONLY this panel's
   *  inputs (day/week activity, people list, per-day strip). The 48h tiles,
   *  feed, devices, errors, PDF failures/latency stay unfiltered. */
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');
  /** Drill-down (#399): at most one open detail per table, so a click on an
   *  open toggle closes it and a click on another swaps it. A disclosure in
   *  the page, not a route or a modal. */
  const [openPersonKey, setOpenPersonKey] = useState<string | null>(null);
  const [openBucket, setOpenBucket] = useState<PdfLatencyRow['source'] | null>(null);
  const now = useMinuteTick();

  // Three streams, in this order (UsageDashboard.test.tsx indexes its
  // captured onSnapshot handlers by it): the 48h telemetry stream the page
  // claims to show, the newest client errors, and the Activity panel's own
  // 30d stream (2026-09-03) — the 48h stream is capped at TELEMETRY_LIMIT
  // and would have to grow past it to cover a month, so this is a SECOND
  // subscription of the same shape with its own ceiling.
  const telemetry = useTelemetryStream({ enabled: allowed, windowMs: WINDOW_MS, limit: TELEMETRY_LIMIT });
  const clientErrors = useClientErrorStream(allowed, ERROR_LIMIT);
  const week = useTelemetryStream({ enabled: allowed, windowMs: WEEK_MS, limit: WEEK_LIMIT, keep: keepActivity });
  // The device join (#547) runs on each stream's whole loaded window, before
  // the window re-cut and the name enrichment: a uid-less row is attributed
  // to the uid its browser carried anywhere in that window.
  const docs = useMemo(() => attributeByDevice(telemetry.docs), [telemetry.docs]);
  const weekDocs = useMemo(() => attributeByDevice(week.docs), [week.docs]);
  const errors = clientErrors.errors;

  // Resolve only verified UIDs, through an admin-only backend lookup.
  const lookupUids = useMemo(
    () => [...docs, ...weekDocs, ...errors].map((d) => d.uid).filter((uid): uid is string => !!uid),
    [docs, weekDocs, errors]
  );
  const { names, failed: namesFailed } = useDisplayNames(allowed, user, lookupUids, now);

  // Everything below is derived from the 48h slice of the stream, re-cut
  // against the ticking `now` so the window keeps advancing on a quiet stream.
  const cutoff = now - WINDOW_MS;

  const recent = useMemo(
    () => enrichTelemetryNames(docs.filter((d) => d.receivedAt.getTime() >= cutoff), names),
    [docs, cutoff, names]
  );

  /** The 48h "Active users" / "Song opens" tiles. Same identity rule as the
   *  Activity panel (activityKey: people, not devices) — #542 retired the
   *  funnel's separate `uid ?? anonId` keying along with the funnel. */
  const recentActivity = useMemo(() => computeActivity(recent), [recent]);
  const grooveSync = useMemo(() => grooveSyncCounts(recent), [recent]);
  // `recent` is already name-enriched, so web leaders/followers with a
  // resolved uid show their display name here; the rest fall back to a
  // prefix (see groovePersonLabel).
  const grooveRows = useMemo(() => grooveSessions(recent), [recent]);
  // Band names for the Groove Sync panel (#547): one groups read per group
  // seen in the rows, resolved like the display names above.
  const grooveGroupIds = useMemo(
    () => grooveRows.map((r) => r.groupId).filter((id): id is string => !!id),
    [grooveRows]
  );
  const { groups: groupNames, failed: groupNamesFailed } = useGroupNames(allowed, grooveGroupIds);
  const pdfFailures = useMemo(() => pdfFailureRows(recent, PDF_FAILURE_LIMIT), [recent]);
  /** Grouped by song + failure label (#542), over the same newest-N rows the
   *  tile counts, so the panel and the tile agree. Sorted here rather than
   *  trusting the stream's order, as pdfFailureRows does. */
  const pdfFailureGroups = useMemo(
    () =>
      groupPdfFailures(
        recent
          .filter((d) => d.event === 'pdf_load_failed')
          .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
          .slice(0, PDF_FAILURE_LIMIT)
      ),
    [recent]
  );
  const renderPanel = useMemo(() => renderOnDevice(recent), [recent]);
  /** Both streams' rows: an account whose only rows are chart loads is in the
   *  48h stream alone, since the 30d one drops them (`keepActivity`). */
  const accountRows = useMemo(() => [...weekDocs, ...docs], [weekDocs, docs]);
  const pdfLatency = useMemo(() => pdfLatencyRows(recent), [recent]);
  const devices = useMemo(() => deviceBreakdown(recent), [recent]);
  /** The Devices panel's two further facets (#350): browser, over web
   *  visitors, and Web vs iPad app. Same per-visitor dedupe as `devices`. */
  const browsers = useMemo(() => browserBreakdown(recent), [recent]);
  const platforms = useMemo(() => platformBreakdown(recent), [recent]);
  const builds = useMemo(() => buildsInField(recent), [recent]);
  const feed = useMemo(() => buildFeed(recent, FEED_LIMIT), [recent]);
  const songs = useMemo(() => topSongs(recent, TOP_SONGS_LIMIT), [recent]);
  const hours = useMemo(
    () => fillHourGaps(bucketByHourPacific(recent.filter((d) => d.event === 'song_open'))),
    [recent]
  );

  const recentErrors = useMemo(
    () => errors.filter((e) => e.receivedAt.getTime() >= cutoff),
    [errors, cutoff]
  );
  const errorGroups = useMemo(() => groupClientErrors(recentErrors, names), [recentErrors, names]);

  // Activity panel: both columns from the 30d stream, each re-cut against the
  // ticking `now` so the rolling edges keep advancing, mirroring `recent`.
  const dayCutoff = now - DAY_MS;
  const weekCutoff = now - WEEK_MS;
  // Computed once and fed to the four memos below (final review, 2026-09-15)
  // rather than each re-filtering `weekDocs` by platform on every render.
  // Name-enriched first: activityKey keys on the resolved display name, so an
  // unenriched post-#519 web row would count as a separate person (2026-09-17).
  const platformFilteredWeekDocs = useMemo(
    () => filterByPlatform(enrichTelemetryNames(weekDocs, names), platformFilter),
    [weekDocs, names, platformFilter]
  );
  const dayActivity = useMemo(
    () => computeActivity(platformFilteredWeekDocs.filter((d) => d.receivedAt.getTime() >= dayCutoff)),
    [platformFilteredWeekDocs, dayCutoff]
  );
  const weekActivity = useMemo(
    () => computeActivity(platformFilteredWeekDocs.filter((d) => d.receivedAt.getTime() >= weekCutoff)),
    [platformFilteredWeekDocs, weekCutoff]
  );
  const weekRows = useMemo(
    () => platformFilteredWeekDocs.filter((d) => d.receivedAt.getTime() >= weekCutoff),
    [platformFilteredWeekDocs, weekCutoff]
  );
  const weekPeople = useMemo(() => activityPeople(weekRows), [weekRows]);
  /** The 48h stream under the same platform toggle: a person's chart load
   *  timings come from here, because the 30d stream drops pdf_load_ok rows
   *  (`keepActivity`). */
  const platformFilteredRecent = useMemo(() => filterByPlatform(recent, platformFilter), [recent, platformFilter]);
  /** People-per-day strip (#479): the same platform-filtered 30d stream,
   *  bucketed into calendar days by usageDashboardLogic's peoplePerDay. */
  const peoplePerDayData = useMemo(
    () => peoplePerDay(platformFilteredWeekDocs, WEEK_DAYS, new Date(now)).map((d) => ({ day: d.day, value: d.people })),
    [platformFilteredWeekDocs, now]
  );
  /** People per Pacific week (#479). Fed the window-cut rows, so every week
   *  is a subset of the 30d "Users" count shown beside it. */
  const peoplePerWeekData = useMemo(
    () => peoplePerWeek(weekRows, WEEK_DAYS, new Date(now)),
    [weekRows, now]
  );
  /** "First seen in the last 30 days" (#479). Fed the whole platform-filtered
   *  stream, uncut, so a person with a row from before the window is left out. */
  const newcomerRows = useMemo(
    () => newcomers(platformFilteredWeekDocs, weekCutoff),
    [platformFilteredWeekDocs, weekCutoff]
  );

  if (!allowed) return <NotAvailable />;

  const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : '—');

  // The query is windowed, but `limit` is still a ceiling: if 48h of activity ever
  // produces more than TELEMETRY_LIMIT beacons, the oldest fall off the end.
  // Say so rather than letting the window narrow silently.
  const atDocCap = docs.length >= TELEMETRY_LIMIT;
  // Same posture for the 30d stream: a full page means older in-week activity
  // fell off the end and the 30d column is an undercount. The cap check reads
  // the raw page size, not the filtered length — the filter would otherwise
  // hide a full page.
  const atWeekCap = week.rawCount >= WEEK_LIMIT;

  const activityRows: { label: string; day: number; week: number }[] = [
    { label: 'Users', day: dayActivity.users, week: weekActivity.users },
    { label: 'Opened a song', day: dayActivity.songOpeners, week: weekActivity.songOpeners },
    { label: 'Song opens', day: dayActivity.songOpens, week: weekActivity.songOpens },
    { label: 'Distinct songs', day: dayActivity.distinctSongs, week: weekActivity.distinctSongs },
  ];

  const deviceMax = devices.length > 0 ? devices[0].count : 0;
  const browserMax = browsers.length > 0 ? browsers[0].count : 0;
  const platformMax = platforms.reduce((m, p) => Math.max(m, p.count), 0);
  const songMax = songs.length > 0 ? songs[0].opens : 0;
  const hourMax = hours.reduce((m, h) => Math.max(m, h.count), 0);

  return (
    <div className="max-w-7xl mx-auto py-6 px-1 space-y-4">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink-strong leading-tight">Usage Dashboard</h1>
          <p className="text-xs text-ink-muted">
            MusicForge · Usage ·{' '}
            {atDocCap ? (
              // Honest about the ceiling: at the cap the window really is
              // "the newest N events", not the full 48h.
              <span className="text-accent">
                newest {TELEMETRY_LIMIT.toLocaleString()} events (over{' '}
                {WINDOW_HOURS}h — some older events not shown)
              </span>
            ) : (
              `last ${WINDOW_HOURS} hours`
            )}
          </p>
        </div>
        <div className="text-xs text-ink-muted text-right">
          {telemetry.failed
            ? 'Live updates interrupted'
            : telemetry.updatedAt
              ? `Live · updated ${stampFormatter.format(telemetry.updatedAt)}`
              : 'Connecting…'}
        </div>
      </header>

      {namesFailed && <StreamError what="Display names" />}
      {groupNamesFailed && <StreamError what={DASHBOARD_COPY.bandNamesStream} />}
      {telemetry.failed && <StreamError what="Telemetry" />}
      {week.failed && <StreamError what="30-day activity" detail={week.errorDetail} />}

      {/* 1. Stat tiles, 48h. The Page views / Unique visitors / Joins tiles
             and the Adoption funnel that sat below the Activity panel were
             pruned in #542: they only ever counted the camp `/join` landing
             beacon, which has no sender any more. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label="Active users" value={recentActivity.songOpeners} note="opened ≥1 song" />
        <StatTile label="Song opens" value={recentActivity.songOpens} />
        <StatTile
          label="Groove Sync"
          value={grooveSync.leads}
          note={`${grooveSync.follows} followers joined`}
        />
        {/* Always shown, even at zero — same posture as the other tiles
            (Groove Sync included) rather than hiding at zero (#363). */}
        <StatTile label="PDF failures" value={pdfFailures.length} note="charts that failed to open" />
      </div>

      {/* 1b. Activity (2026-09-03) — people and song opens over 24h and 30d,
             from its own 30d stream. The two people rows dedupe on
             activityKey (displayName, else uid, else anonId — people, not
             devices; see its comment for why);
             "Distinct songs" is the note for "Song opens", given its own row
             for tabular clarity. "Show people" lists the 30d identities. */}
      <Panel
        title="Activity"
        aside={
          atWeekCap ? (
            <span className="text-accent">
              30d capped at {WEEK_LIMIT.toLocaleString()} events — older activity not counted
            </span>
          ) : (
            `${WEEK_DAYS}d window`
          )
        }
      >
        {/* Platform toggle (#479) — scoped to this panel's own inputs only:
            day/week activity, the people list, and the per-day strip below.
            Everything else on the page (48h tiles, feed, devices, errors,
            PDF failures/latency) is unaffected. */}
        <div className="flex gap-1" role="group" aria-label="Platform">
          {PLATFORM_FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => setPlatformFilter(value)}
              aria-pressed={platformFilter === value}
              className={`px-2 py-1 text-xs border-2 rounded-none ${
                choiceClasses(platformFilter === value)
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {!week.loaded ? (
          <EmptyNote>Loading…</EmptyNote>
        ) : weekDocs.length === 0 ? (
          <EmptyNote>No activity yet in the last {WEEK_DAYS} days.</EmptyNote>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full max-w-md text-xs tabular-nums">
                <thead>
                  <tr className="text-[11px] text-ink-muted uppercase tracking-wider">
                    <th scope="col" className="text-left font-medium pb-1">
                      <span className="sr-only">Metric</span>
                    </th>
                    <th scope="col" className="text-right font-medium pb-1">Last 24h</th>
                    <th scope="col" className="text-right font-medium pb-1">Last {WEEK_DAYS}d</th>
                  </tr>
                </thead>
                <tbody>
                  {activityRows.map((r) => (
                    <tr key={r.label} className="border-t border-line">
                      <th scope="row" className="py-1 text-left font-normal text-ink">{r.label}</th>
                      <td className="py-1 text-right text-ink-strong font-semibold">{r.day.toLocaleString()}</td>
                      <td className="py-1 text-right text-ink-strong font-semibold">{r.week.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* People per day (#479) — one bar per Pacific calendar day over
                the same platform-filtered 30d stream, oldest first. */}
            <DayStrip
              data={peoplePerDayData}
              label="People per day"
              unit={(n) => `${n} ${n === 1 ? 'person' : 'people'}`}
              testId="people-per-day-bar"
            />
            <PeoplePerWeekTable weeks={peoplePerWeekData} total={weekActivity.users} />
            <div>
              <button
                type="button"
                onClick={() => setShowPeople((v) => !v)}
                aria-expanded={showPeople}
                className="text-xs text-accent hover:underline"
              >
                {showPeople ? 'Hide people' : `Show people (${weekPeople.length})`}
              </button>
            </div>
            {showPeople && (
              <div className="overflow-x-auto" data-testid="people-table">
                <table className="w-full max-w-xl text-xs tabular-nums">
                  <thead>
                    <tr className="text-[11px] text-ink-muted uppercase tracking-wider">
                      <th scope="col" className="text-left font-medium pb-1">Name</th>
                      <th scope="col" className="text-right font-medium pb-1">Platform / device</th>
                      <th scope="col" className="text-right font-medium pb-1">Devices</th>
                      <th scope="col" className="text-right font-medium pb-1">Active days</th>
                      <th scope="col" className="text-right font-medium pb-1">Sessions</th>
                      <th scope="col" className="text-right font-medium pb-1">Song opens</th>
                      <th scope="col" className="text-right font-medium pb-1">Last seen</th>
                      <th scope="col" className="text-right font-medium pb-1">
                        <span className="sr-only">{DRILL_DOWN_COPY.personToggle}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {weekPeople.map((p) => (
                      <Fragment key={p.key}>
                        <tr
                          className={`border-t border-line ${p.anonymous ? 'text-ink-muted' : 'text-ink'}`}
                        >
                          {/* The name opens the person view (#542): the
                              merged iPad-app + web picture for a named row,
                              this account or device alone otherwise. */}
                          <th scope="row" className="py-1 text-left font-normal" title={p.key}>
                            <Link to={personPath(p.personKey)} className="text-accent hover:underline">
                              {p.name}
                            </Link>
                            {/* #547: the device join's badges, in the person
                                view's "matched by name" badge's clothes. */}
                            {p.matchedByDevice && (
                              <span
                                className="ml-1.5 px-1.5 py-0.5 border border-line rounded-none text-[10px] uppercase tracking-wider text-ink"
                                title={DASHBOARD_COPY.matchedByDeviceHint}
                              >
                                {DASHBOARD_COPY.matchedByDevice}
                              </span>
                            )}
                            {p.sharedDeviceAccounts > 0 && (
                              <span
                                className="ml-1.5 px-1.5 py-0.5 border border-line rounded-none text-[10px] uppercase tracking-wider text-ink"
                                title={DASHBOARD_COPY.sharedDeviceHint}
                              >
                                {DASHBOARD_COPY.sharedDevice(p.sharedDeviceAccounts)}
                              </span>
                            )}
                          </th>
                          <td className="py-1 text-right">{p.platforms.join(", ")}</td>
                          <td className="py-1 text-right">{p.devices.toLocaleString()}</td>
                          <td className="py-1 text-right">{p.activeDays.toLocaleString()}</td>
                          <td className="py-1 text-right">{p.sessions.toLocaleString()}</td>
                          <td className="py-1 text-right">{p.songOpens.toLocaleString()}</td>
                          <td className="py-1 text-right whitespace-nowrap">{stampFormatter.format(p.lastSeen)}</td>
                          <td className="py-1 pl-2 text-right">
                            {/* Drill-down (#399). The name above stays the link
                                to the person view, so the disclosure is its own
                                button; one detail open at a time. */}
                            <button
                              type="button"
                              onClick={() => setOpenPersonKey((k) => (k === p.key ? null : p.key))}
                              aria-expanded={openPersonKey === p.key}
                              aria-label={DRILL_DOWN_COPY.personToggleLabel(p.name)}
                              className="text-accent hover:underline"
                            >
                              {DRILL_DOWN_COPY.personToggle}
                            </button>
                          </td>
                        </tr>
                        {openPersonKey === p.key && (
                          <tr className="border-t border-line text-left">
                            <td colSpan={8}>
                              <PersonDetailBlock
                                personKey={p.key}
                                name={p.name}
                                weekRows={weekRows}
                                loadRows={platformFilteredRecent}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {/* Newcomers (#479), under the people table and behind the same
                toggle: the window holds the same people, ordered by first seen. */}
            {showPeople && <NewcomersTable rows={newcomerRows} />}
          </>
        )}
      </Panel>

      {/* Groove Sync sessions (#542) — one row per groove_lead in the
             48h slice, followers paired by groupId + leaderId + time
             window (see grooveSessions). Band NAME is not in telemetry
             and neither client sends bandCode on groove beacons, so the
             Band cell resolves the groupId through `useGroupNames` (#547)
             and falls back to the short id until it does. */}
      <Panel
        title="Groove Sync sessions"
        aside={grooveRows.length > 0 ? `${grooveRows.length} in ${WINDOW_HOURS}h · Pacific time` : undefined}
      >
        {!telemetry.loaded ? (
          <EmptyNote>Loading…</EmptyNote>
        ) : grooveRows.length === 0 ? (
          <EmptyNote>No Groove Sync sessions in the last {WINDOW_HOURS}h</EmptyNote>
        ) : (
          <GrooveSessionsTable rows={grooveRows} groups={groupNames} />
        )}
      </Panel>

      {/* 4a. Song opens by hour (mockup C) — full width; a 48-column axis
             needs the room. Single series, so no legend: the title names it. */}
      <Panel
        title="Song opens by hour"
        aside={hours.length > 0 ? 'Pacific time' : undefined}
      >
        {hours.length === 0 ? (
          <EmptyNote>No song opens yet in this window.</EmptyNote>
        ) : (
          <>
            <div className="flex items-end gap-[3px] h-28">
              {hours.map((h) => {
                const isPeak = h.count === hourMax && hourMax > 0;
                return (
                  <div
                    key={h.hourLabel}
                    className="flex-1 h-full flex flex-col justify-end min-w-0"
                    title={`${longHourLabel(h.hourLabel)} — ${h.count} open${h.count === 1 ? '' : 's'}`}
                  >
                    <div
                      className={`${isPeak ? 'bg-accent' : 'bg-accent-strong'} rounded-t-[4px]`}
                      style={{
                        height: hourMax > 0 ? `${Math.max((h.count / hourMax) * 100, h.count > 0 ? 3 : 0)}%` : '0%',
                      }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between text-[10px] text-ink-muted">
              <span>{shortHourLabel(hours[0].hourLabel)}</span>
              {hours.length > 2 && (
                <span>{shortHourLabel(hours[Math.floor(hours.length / 2)].hourLabel)}</span>
              )}
              <span>{shortHourLabel(hours[hours.length - 1].hourLabel)}</span>
            </div>
            <div className="text-[11px] text-ink-muted">
              Peak hour: {hourMax} open{hourMax === 1 ? '' : 's'}.
            </div>
          </>
        )}
      </Panel>

      {/* 3 + 4b. Live feed (mockup B) beside the remaining ops panels (C). */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <Panel title="Live feed" aside="newest first">
          {!telemetry.loaded ? (
            <EmptyNote>Loading…</EmptyNote>
          ) : feed.length === 0 ? (
            <EmptyNote>Nothing yet in this window.</EmptyNote>
          ) : (
            <div className="flex flex-col max-h-[28rem] overflow-y-auto">
              {feed.map((row, i) => (
                <div
                  key={`${row.at.getTime()}-${i}`}
                  className="flex items-baseline gap-3 py-1.5 border-b border-line last:border-b-0"
                >
                  <div className="w-16 shrink-0 text-xs text-ink-muted tabular-nums">
                    {pacificTime(row.at)}
                  </div>
                  <div className="text-sm text-ink min-w-0 break-words">
                    {row.name && row.personKey ? (
                      <>
                        <Link to={personPath(row.personKey)} className="text-accent hover:underline">
                          {row.name}
                        </Link>
                        {row.text.slice(row.name.length)}
                      </>
                    ) : (
                      row.text
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <div className="space-y-4">
          {/* Top songs (C) */}
          <Panel
            title="Top songs"
            aside={`${recentActivity.songOpens.toLocaleString()} opens`}
          >
            {songs.length === 0 ? (
              <EmptyNote>No song opens yet in this window.</EmptyNote>
            ) : (
              <>
                <div className="flex flex-col gap-2">
                  {songs.map((s) => (
                    <BarRow key={s.title} label={s.title} value={s.opens} max={songMax} labelWidth="w-40" />
                  ))}
                </div>
                <div className="text-[11px] text-ink-muted">
                  Counts every chart open, including re-opens and in-place chart
                  edits — not unique songs viewed.
                </div>
              </>
            )}
          </Panel>

          {/* Devices (C) */}
          <Panel
            title="Devices"
            aside={`${devices.reduce((n, d) => n + d.count, 0).toLocaleString()} people`}
          >
            {devices.length === 0 ? (
              <EmptyNote>No devices seen yet in this window.</EmptyNote>
            ) : (
              <>
                <div className="flex flex-col gap-2" data-testid="breakdown-device">
                  <BreakdownLabel>Device</BreakdownLabel>
                  {devices.map((d) => (
                    <BarRow key={d.label} label={d.label} value={d.count} max={deviceMax} labelWidth="w-28" />
                  ))}
                </div>
                {/* #350: browser (web visitors only — the app has no browser)
                    and Web vs iPad app, beside each other under the device
                    list; the panel sits in the half-width column, so three
                    across would leave no room for a bar. Same single accent
                    hue and printed value as every BarRow on the page. */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                  <div className="flex flex-col gap-2" data-testid="breakdown-browser">
                    <BreakdownLabel>Browser</BreakdownLabel>
                    {browsers.length === 0 ? (
                      <EmptyNote>No web visitors.</EmptyNote>
                    ) : (
                      browsers.map((b) => (
                        <BarRow key={b.label} label={b.label} value={b.count} max={browserMax} labelWidth="w-24" />
                      ))
                    )}
                  </div>
                  <div className="flex flex-col gap-2" data-testid="breakdown-platform">
                    <BreakdownLabel>Platform</BreakdownLabel>
                    {platforms.map((p) => (
                      <BarRow key={p.label} label={p.label} value={p.count} max={platformMax} labelWidth="w-24" />
                    ))}
                  </div>
                </div>
                <div className="text-[11px] text-ink-muted">
                  One row per visitor in each list, by their latest event: device and browser from
                  the user-agent the server saw, platform from the beacon. Browsers count web
                  visitors only, so they add up to the Web count.
                </div>
              </>
            )}
          </Panel>

          {/* Builds in the field (#547, 2026-09-16): which web/iOS build
              every beacon in the window came from, so a beacon with neither
              uid nor name (the 09-14 rehearsal blackout) can still be
              pinned to a version. iOS build is parsed from its user agent;
              web from the beacon's own `build` field. */}
          <Panel
            title="Builds in the field"
            aside={`${WINDOW_HOURS}h window`}
            hint={BUILDS_HINT}
          >
            {builds.length === 0 ? (
              <EmptyNote>No beacons yet in this window.</EmptyNote>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs tabular-nums">
                    <thead>
                      <tr className="text-[11px] text-ink-muted uppercase tracking-wider">
                        <th scope="col" className="text-left font-medium pb-1">Build</th>
                        <th scope="col" className="text-right font-medium pb-1">People</th>
                        <th scope="col" className="text-right font-medium pb-1">Rows</th>
                        <th scope="col" className="text-right font-medium pb-1">Last seen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {builds.map((b) => (
                        <tr key={`${b.platform}:${b.build}`} className="border-t border-line text-ink">
                          <td className="py-1 text-ink-strong">
                            {b.platform === 'ios' ? 'iOS' : 'Web'} · {b.build}
                          </td>
                          <td className="py-1 text-right">{b.people.toLocaleString()}</td>
                          <td className="py-1 text-right">{b.rows.toLocaleString()}</td>
                          <td className="py-1 text-right whitespace-nowrap">{stampFormatter.format(b.lastSeen)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="text-[11px] text-ink-muted">
                  Which app version people were running. Hover the card for what the columns mean.
                </div>
              </>
            )}
          </Panel>

          {/* Errors (A / C) — grouped by message + source (#542) with who,
              device and page; the count in the aside is reports, not groups. */}
          <Panel
            title="Errors"
            aside={
              recentErrors.length > 0 ? (
                <span className="text-danger font-semibold">
                  {recentErrors.length} in {WINDOW_HOURS}h
                </span>
              ) : undefined
            }
          >
            <ErrorsCopyControl names={names} />
            {clientErrors.failed ? (
              <StreamError what="Client errors" />
            ) : errorGroups.length === 0 ? (
              <EmptyNote>No client errors in this window.</EmptyNote>
            ) : (
              <ErrorGroupList groups={errorGroups} />
            )}
          </Panel>

          {/* PDF failures (#363) — routed through the same telemetry beacon
              as everything else on this page (see usageBeacon.ts / api.py's
              /api/v2/telemetry), not the separate clientErrors collection
              the Errors panel above reads. Derived straight from `recent`
              like Groove Sync/devices/top songs — no extra subscription.
              Grouped by song + failure kind (#542). */}
          <Panel
            title="PDF failures"
            aside={
              pdfFailures.length > 0 ? (
                <span className="text-danger font-semibold">
                  {pdfFailures.length} in {WINDOW_HOURS}h
                </span>
              ) : undefined
            }
          >
            {pdfFailureGroups.length === 0 ? (
              <EmptyNote>No PDF failures in this window.</EmptyNote>
            ) : (
              <PdfFailureGroupList groups={pdfFailureGroups} />
            )}
          </Panel>

          {/* Render on device: engraved-here opens, server fallbacks and
              bundle imports over the 48h slice, beside the chart load panel. */}
          <Panel
            title={RENDER_PANEL_COPY.title}
            aside={RENDER_PANEL_COPY.totals(renderPanel.engraved, renderPanel.fallbacks)}
          >
            {!telemetry.loaded ? <EmptyNote>Loading…</EmptyNote> : <RenderOnDeviceBody data={renderPanel} />}
          </Panel>

          {/* Chart load times (docs/archive.md, step 4). The
              success-path twin of the failures panel: p50/p95 of the total
              wait by source, and how many opens the backend had to compile
              (cached=false). `follow` is a Groove Sync follower waiting on
              the leader's song change — the row a tester's report lives in. */}
          <Panel
            title="Chart load times"
            aside={
              pdfLatency.length > 0
                ? `${pdfLatency.reduce((n, r) => n + r.count, 0)} opens in ${WINDOW_HOURS}h`
                : undefined
            }
          >
            {pdfLatency.length === 0 ? (
              <EmptyNote>No chart opens reported in this window.</EmptyNote>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead>
                    <tr className="text-[11px] text-ink-muted uppercase tracking-wider">
                      <th scope="col" className="text-left font-medium pb-1">Source</th>
                      <th scope="col" className="text-right font-medium pb-1">Opens</th>
                      <th scope="col" className="text-right font-medium pb-1">p50</th>
                      <th scope="col" className="text-right font-medium pb-1">p95</th>
                      <th scope="col" className="text-right font-medium pb-1" title="Opens the backend had to compile (cached=false)">
                        Compiled
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pdfLatency.map((r) => (
                      <Fragment key={r.source}>
                        <tr data-testid={`pdf-latency-${r.source}`} className="border-t border-line">
                          <td className="py-1 text-ink-strong">
                            {/* Drill-down (#399): the bucket is this source row;
                                its detail lists the rows behind its p50/p95. */}
                            <button
                              type="button"
                              onClick={() => setOpenBucket((s) => (s === r.source ? null : r.source))}
                              aria-expanded={openBucket === r.source}
                              aria-label={DRILL_DOWN_COPY.bucketToggleLabel(r.source)}
                              className="text-accent hover:underline"
                            >
                              {r.source}
                            </button>
                          </td>
                          <td className="py-1 text-right text-ink-strong">{r.count.toLocaleString()}</td>
                          <td className="py-1 text-right text-ink-strong">{formatMs(r.p50Ms)}</td>
                          <td className="py-1 text-right text-ink-strong">{formatMs(r.p95Ms)}</td>
                          <td className="py-1 text-right text-ink-muted">
                            {r.coldCount.toLocaleString()} ({pct(r.coldCount, r.count)})
                          </td>
                        </tr>
                        {openBucket === r.source && (
                          <tr className="border-t border-line text-left">
                            <td colSpan={5}>
                              <LatencyBucketBlock source={r.source} docs={recent} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
                {/* Source legend (#542): the table's row names are the
                    client's PdfLoadSource values; say what each one means
                    for a reader who was not in that code. */}
                <p className="mt-2 text-[11px] text-ink-muted" data-testid="pdf-latency-explainer">
                  <span className="text-ink">tap</span> = a person opened a chart and waited.{' '}
                  <span className="text-ink">prefetch</span> = the app fetched the next setlist chart ahead; nobody was waiting.{' '}
                  <span className="text-ink">follow</span> = a Groove Sync follower's chart arriving from the leader.{' '}
                  <span className="text-ink">switch</span> = the app re-rendered the open chart itself after its key changed.
                </p>
              </div>
            )}
          </Panel>
        </div>
      </div>

      {/* Render on device, by account (#1051): full width for its six
          columns, and closed until asked for, since opening it reads profiles. */}
      <DeviceRenderAccounts
        activity={accountRows}
        recent={recent}
        names={names}
        viewerUid={user?.uid}
        loaded={week.loaded && (telemetry.loaded || telemetry.failed)}
        recentFailed={telemetry.failed}
        capped={atWeekCap}
      />
    </div>
  );
}
