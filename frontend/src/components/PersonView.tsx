// Person view (#542, PR c): one person's last 30 days across the iPad app
// and the web, reached from the dashboard's people list at
// `/dashboard/person/:key`. Same gate as /dashboard. The key rule and the
// iPad/web merge rule are documented on the person-view section of
// usageDashboardLogic.ts (personKeyFor / mergePersonRows); this component is
// the thin shell around those shapers.
import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import {
  activityPerDay,
  attributeByDevice,
  enrichTelemetryNames,
  formatMs,
  groupClientErrors,
  groupPdfFailures,
  mergePersonRows,
  pdfLatencyRows,
  personDevices,
  personGrooveSessions,
  personKeyFor,
  personLabel,
  personSessions,
  personSongs,
  resolvePersonKey,
} from './usageDashboardLogic';
import {
  DASHBOARD_COPY,
  WEEK_DAYS,
  WEEK_LIMIT,
  WEEK_MS,
  isDashboardViewer,
  stampFormatter,
} from './dashboardShared';
import {
  DayStrip,
  EmptyNote,
  ErrorGroupList,
  GrooveSessionsTable,
  NotAvailable,
  Panel,
  PdfFailureGroupList,
  StreamError,
} from './DashboardPanels';
import {
  useClientErrorStream,
  useDisplayNames,
  useMinuteTick,
  useTelemetryStream,
} from './useDashboardStreams';

/** The newest N client errors, filtered to the person client-side. The
 *  collection has no composite index for `where('uid') + orderBy(receivedAt)`
 *  and does not need one at this volume; the panel says how far back it saw. */
const PERSON_ERROR_LIMIT = 200;

export function PersonView() {
  const { user } = useAuth();
  const allowed = isDashboardViewer(user?.uid);
  // react-router decodes the param, so this is the key `personPath` encoded.
  const { key: rawKey } = useParams<{ key: string }>();
  const key = rawKey ?? '';
  const now = useMinuteTick();

  // Two streams, in this order (PersonView.test.tsx indexes by it): the
  // person view's own 30d telemetry stream — every event, since songs,
  // groove and pdf diagnostics are all shown — and the newest client errors.
  // Same WEEK_LIMIT cap as the dashboard's 30d stream (#541).
  const week = useTelemetryStream({ enabled: allowed, windowMs: WEEK_MS, limit: WEEK_LIMIT });
  const clientErrors = useClientErrorStream(allowed, PERSON_ERROR_LIMIT);

  // Same device join as the dashboard (#547), so the rows a "matched by
  // device" person's list row counted are the rows this view shows.
  const weekDocs = useMemo(() => attributeByDevice(week.docs), [week.docs]);
  const lookupUids = useMemo(
    () => [...weekDocs, ...clientErrors.errors].map((d) => d.uid).filter((uid): uid is string => !!uid),
    [weekDocs, clientErrors.errors]
  );
  const { names, failed: namesFailed } = useDisplayNames(allowed, user, lookupUids, now);

  const weekCutoff = now - WEEK_MS;
  const enriched = useMemo(
    () => enrichTelemetryNames(weekDocs.filter((d) => d.receivedAt.getTime() >= weekCutoff), names),
    [weekDocs, weekCutoff, names]
  );
  // A `uid:` link minted before the name resolved lands on the merged view
  // once it has (resolvePersonKey) — the merge rule applied to the URL.
  const effectiveKey = useMemo(() => resolvePersonKey(key, names), [key, names]);
  const merged = useMemo(() => mergePersonRows(enriched, effectiveKey), [enriched, effectiveKey]);
  const personDocs = merged.docs;
  const matchedByDeviceRows = useMemo(() => personDocs.filter((d) => d.matchedByDevice).length, [personDocs]);

  const devices = useMemo(() => personDevices(personDocs), [personDocs]);
  const perDay = useMemo(
    () => activityPerDay(personDocs, WEEK_DAYS, new Date(now)).map((d) => ({ day: d.day, value: d.count })),
    [personDocs, now]
  );
  const sessions = useMemo(() => personSessions(personDocs), [personDocs]);
  const songs = useMemo(() => personSongs(personDocs), [personDocs]);
  const latency = useMemo(() => pdfLatencyRows(personDocs), [personDocs]);
  const groove = useMemo(() => personGrooveSessions(enriched, effectiveKey), [enriched, effectiveKey]);
  const pdfFailureGroups = useMemo(() => groupPdfFailures(personDocs), [personDocs]);
  const errorGroups = useMemo(
    () =>
      groupClientErrors(
        clientErrors.errors.filter(
          (e) =>
            e.receivedAt.getTime() >= weekCutoff &&
            personKeyFor({ uid: e.uid, displayName: e.uid ? names[e.uid] : undefined }) === effectiveKey
        ),
        names
      ),
    [clientErrors.errors, weekCutoff, names, effectiveKey]
  );

  if (!allowed) return <NotAvailable />;

  const atWeekCap = week.rawCount >= WEEK_LIMIT;
  const songOpens = songs.reduce((n, s) => n + s.opens, 0);
  const nothingYet = week.loaded && personDocs.length === 0 && errorGroups.length === 0;

  return (
    <div className="max-w-7xl mx-auto py-6 px-1 space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-ink-muted">
            <Link to="/dashboard" className="text-accent hover:underline">← Usage Dashboard</Link>
          </p>
          <h1 className="text-2xl font-bold text-ink-strong leading-tight">{personLabel(effectiveKey)}</h1>
          <p className="text-xs text-ink-muted flex flex-wrap items-center gap-2">
            <span>Last {WEEK_DAYS} days · Pacific time</span>
            {merged.matchedByName && (
              // Ruling 3 on #542: iPad-app rows (displayName + anonId) and
              // web rows (uid → name) are one person by resolved display
              // name. Say so; two people sharing a name merging is accepted.
              <span
                className="px-1.5 py-0.5 border border-line rounded-none text-[10px] uppercase tracking-wider text-ink"
                title={`${merged.identities} accounts or devices share this display name — iPad app rows and web rows are merged by name`}
              >
                matched by name · {merged.identities} identities
              </span>
            )}
            {matchedByDeviceRows > 0 && (
              // #547: rows this person's browser sent with no uid, counted
              // here because the same browser was signed in to the account.
              <span
                className="px-1.5 py-0.5 border border-line rounded-none text-[10px] uppercase tracking-wider text-ink"
                title={DASHBOARD_COPY.matchedByDeviceHint}
              >
                {DASHBOARD_COPY.matchedByDevice} · {matchedByDeviceRows} {matchedByDeviceRows === 1 ? 'row' : 'rows'}
              </span>
            )}
            {atWeekCap && (
              <span className="text-accent">
                30d capped at {WEEK_LIMIT.toLocaleString()} events — older activity not shown
              </span>
            )}
          </p>
        </div>
        <div className="text-xs text-ink-muted text-right">
          {week.failed
            ? 'Live updates interrupted'
            : week.updatedAt
              ? `Live · updated ${stampFormatter.format(week.updatedAt)}`
              : 'Connecting…'}
        </div>
      </header>

      {namesFailed && <StreamError what="Display names" />}
      {week.failed && <StreamError what="30-day activity" detail={week.errorDetail} />}
      {clientErrors.failed && <StreamError what="Client errors" />}

      {!week.loaded ? (
        <EmptyNote>Loading…</EmptyNote>
      ) : nothingYet ? (
        <EmptyNote>
          Nothing from this person in the last {WEEK_DAYS} days.{' '}
          <Link to="/dashboard" className="text-accent hover:underline">Back to the dashboard</Link>
        </EmptyNote>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <Panel title="Devices and platforms" aside={`${personDocs.length.toLocaleString()} events`}>
              {devices.length === 0 ? (
                <EmptyNote>No events in this window.</EmptyNote>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs tabular-nums">
                    <thead>
                      <tr className="text-[11px] text-ink-muted uppercase tracking-wider">
                        <th scope="col" className="text-left font-medium pb-1">Platform / device</th>
                        {/* #547: which build(s) this device sent — 'unknown' rows are
                            hidden here (a pre-#547 beacon or unparseable iOS UA tells
                            the reader nothing); an em dash shows when that's all there is. */}
                        <th scope="col" className="text-left font-medium pb-1">Build</th>
                        <th scope="col" className="text-right font-medium pb-1">Events</th>
                        <th scope="col" className="text-right font-medium pb-1">Last seen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {devices.map((d) => (
                        <tr key={d.label} className="border-t border-line text-ink">
                          <td className="py-1 text-ink-strong">{d.label}</td>
                          <td className="py-1 text-ink-muted">
                            {d.builds.filter((b) => b !== 'unknown').join(', ') || '—'}
                          </td>
                          <td className="py-1 text-right">{d.events.toLocaleString()}</td>
                          <td className="py-1 text-right whitespace-nowrap">{stampFormatter.format(d.lastSeen)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel title="Activity per day" aside={`${WEEK_DAYS}d window`}>
              <DayStrip
                data={perDay}
                label="Events per day"
                unit={(n) => `${n} event${n === 1 ? '' : 's'}`}
                testId="person-per-day-bar"
              />
            </Panel>
          </div>

          {/* Sessions: the people list's rule (a gap over SESSION_GAP_MS
              starts a new one), so the count here matches that column. */}
          <Panel title="Sessions" aside={sessions.length > 0 ? `${sessions.length} · 1h gap` : undefined}>
            {sessions.length === 0 ? (
              <EmptyNote>No sessions in this window.</EmptyNote>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[11px] text-ink-muted uppercase tracking-wider">
                      <th scope="col" className="text-left font-medium pb-1 whitespace-nowrap">Start</th>
                      <th scope="col" className="text-left font-medium pb-1 whitespace-nowrap">End</th>
                      <th scope="col" className="text-right font-medium pb-1">Song opens</th>
                      <th scope="col" className="text-left font-medium pb-1">Songs</th>
                      <th scope="col" className="text-left font-medium pb-1">Platform / device</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((s) => (
                      <tr key={s.start.getTime()} className="border-t border-line text-ink align-top">
                        <td className="py-1 pr-3 whitespace-nowrap tabular-nums">{stampFormatter.format(s.start)}</td>
                        <td className="py-1 pr-3 whitespace-nowrap tabular-nums">{stampFormatter.format(s.end)}</td>
                        <td className="py-1 pr-3 text-right tabular-nums">{s.songOpens.toLocaleString()}</td>
                        <td className="py-1 pr-3 break-words">
                          {s.songs.length === 0 ? <span className="text-ink-muted">—</span> : s.songs.join(', ')}
                        </td>
                        <td className="py-1">{s.platforms.join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {/* Songs opened, with the keys they were opened in and the load
              times reported for the title (any source — the table below
              breaks the same loads down by source). */}
          <Panel title="Songs opened" aside={songOpens > 0 ? `${songOpens.toLocaleString()} opens` : undefined}>
            {songs.length === 0 ? (
              <EmptyNote>No song opens in this window.</EmptyNote>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-[11px] text-ink-muted uppercase tracking-wider">
                      <th scope="col" className="text-left font-medium pb-1">Song</th>
                      <th scope="col" className="text-right font-medium pb-1">Opens</th>
                      <th scope="col" className="text-left font-medium pb-1">Keys</th>
                      <th scope="col" className="text-right font-medium pb-1" title="pdf_load_ok rows for the title, any source">Loads</th>
                      <th scope="col" className="text-right font-medium pb-1">p50 load</th>
                      <th scope="col" className="text-right font-medium pb-1 whitespace-nowrap">Last opened</th>
                    </tr>
                  </thead>
                  <tbody>
                    {songs.map((s) => (
                      <tr key={s.title} className="border-t border-line text-ink">
                        <td className="py-1 pr-3 text-ink-strong">
                          <div className="truncate max-w-[20rem]" title={s.title}>{s.title}</div>
                        </td>
                        <td className="py-1 pr-3 text-right tabular-nums">{s.opens.toLocaleString()}</td>
                        <td className="py-1 pr-3 font-mono">{s.keys.length === 0 ? <span className="text-ink-muted">—</span> : s.keys.join(', ')}</td>
                        <td className="py-1 pr-3 text-right tabular-nums">{s.loads.toLocaleString()}</td>
                        <td className="py-1 pr-3 text-right tabular-nums">{s.p50Ms === undefined ? '—' : formatMs(s.p50Ms)}</td>
                        <td className="py-1 text-right whitespace-nowrap tabular-nums">{stampFormatter.format(s.lastOpened)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {latency.length > 0 && (
                  <p className="mt-2 text-[11px] text-ink-muted">
                    Load times by source:{' '}
                    {latency.map((r, i) => (
                      <span key={r.source}>
                        {i > 0 && ' · '}
                        <span className="text-ink">{r.source}</span> {r.count} (p50 {formatMs(r.p50Ms)}, p95 {formatMs(r.p95Ms)})
                      </span>
                    ))}
                  </p>
                )}
              </div>
            )}
          </Panel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <Panel title="Groove Sync sessions led" aside={groove.led.length > 0 ? `${groove.led.length}` : undefined}>
              {groove.led.length === 0 ? (
                <EmptyNote>Led no Groove Sync sessions in this window.</EmptyNote>
              ) : (
                <GrooveSessionsTable rows={groove.led} />
              )}
            </Panel>
            <Panel title="Groove Sync sessions joined" aside={groove.joined.length > 0 ? `${groove.joined.length}` : undefined}>
              {groove.joined.length === 0 ? (
                <EmptyNote>Joined no Groove Sync sessions in this window.</EmptyNote>
              ) : (
                <GrooveSessionsTable rows={groove.joined} />
              )}
            </Panel>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {/* Errors: only rows with a VERIFIED uid can be attributed, and
                only once that uid resolves to this name (or the key is that
                uid). iPad-app rows never report here — app.py writes
                platform 'web' on every clientErrors doc. */}
            <Panel
              title="Errors"
              aside={
                // The cap is across ALL users' reports (no where(uid) — no
                // composite index), so an older error of this person can be
                // pushed out by other people's newer ones. Say so always,
                // not only in the empty state (#541's silent-cap lesson).
                errorGroups.length > 0 ? (
                  <span>
                    <span className="text-danger font-semibold">
                      {errorGroups.reduce((n, g) => n + g.count, 0)} in {WEEK_DAYS}d
                    </span>
                    {` · newest ${PERSON_ERROR_LIMIT} reports checked`}
                  </span>
                ) : (
                  `newest ${PERSON_ERROR_LIMIT} reports checked`
                )
              }
            >
              {errorGroups.length === 0 ? (
                <EmptyNote>No client errors from this person in this window.</EmptyNote>
              ) : (
                <ErrorGroupList groups={errorGroups} link={false} />
              )}
            </Panel>
            <Panel
              title="PDF failures"
              aside={
                pdfFailureGroups.length > 0 ? (
                  <span className="text-danger font-semibold">
                    {pdfFailureGroups.reduce((n, g) => n + g.count, 0)} in {WEEK_DAYS}d
                  </span>
                ) : undefined
              }
            >
              {pdfFailureGroups.length === 0 ? (
                <EmptyNote>No PDF failures from this person in this window.</EmptyNote>
              ) : (
                <PdfFailureGroupList groups={pdfFailureGroups} link={false} />
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
