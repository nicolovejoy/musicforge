// Presentational pieces shared by the usage dashboard and the person view
// (#542): the panel frame, the empty/error notes, the per-day strip, and the
// three tables/lists both pages render (Groove Sync sessions, grouped client
// errors, grouped PDF failures), plus the Activity panel's people-per-week
// table and newcomers list (#479). Components only — constants and
// formatters are in dashboardShared.ts.
import { Link } from 'react-router-dom';
import { DASHBOARD_COPY, PEOPLE_PANEL_COPY, RENDER_PANEL_COPY, pacificTime, stampFormatter } from './dashboardShared';
import { formatImportDuration, type RenderOnDevice } from './renderOnDeviceDashboardLogic';
import {
  grooveBandCell,
  personPath,
  type ClientErrorGroup,
  type GroupNames,
  type GrooveSessionRow,
  type Newcomer,
  type PdfFailureGroup,
  type PeopleWeek,
  type PersonRef,
} from './usageDashboardLogic';

export function Panel({
  title,
  aside,
  children,
  className = '',
  hint,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** Plain-language explainer shown on hover anywhere over the card. */
  hint?: string;
}) {
  return (
    <section
      title={hint}
      className={`bg-surface border-2 border-line rounded-none p-4 flex flex-col gap-3 ${hint ? 'cursor-help' : ''} ${className}`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink-strong">{title}</h2>
        {aside && <div className="text-xs text-ink-muted">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function StreamError({ what, detail }: { what: string; detail?: string }) {
  return (
    <div className="text-xs text-danger">
      <div>{what} stream unavailable — the rest of the page is still live.</div>
      {detail && <div className="text-ink-muted">{detail}</div>}
    </div>
  );
}

export function EmptyNote({ children }: { children: React.ReactNode }) {
  return <div className="text-xs text-ink-muted py-2">{children}</div>;
}

/** The gate's refusal — same copy on both routes. */
export function NotAvailable() {
  return (
    <div className="max-w-md mx-auto py-16 text-center">
      <h1 className="text-xl font-bold text-ink-strong mb-2">Not available</h1>
      <p className="text-ink-muted">This page isn't available on your account.</p>
    </div>
  );
}

/**
 * One bar per calendar day, oldest first. Every bar shows a minimum 2px stub
 * even at 0 so the day exists visually; only the first and last day are
 * labeled below. `unit` words the hover title ("3 people", "3 events").
 */
export function DayStrip({
  data,
  label,
  unit,
  testId,
}: {
  data: { day: string; value: number }[];
  label: string;
  unit: (n: number) => string;
  testId: string;
}) {
  const max = data.reduce((m, d) => Math.max(m, d.value), 0);
  return (
    <div>
      <div className="text-[11px] text-ink-muted uppercase tracking-wider mb-1">{label}</div>
      <div
        className="flex items-end gap-[3px] h-16"
        role="img"
        aria-label={
          data.length > 0 ? `${label}, ${data[0].day} to ${data[data.length - 1].day}` : label
        }
      >
        {data.map((d) => {
          const heightPct = max > 0 ? (d.value / max) * 100 : 0;
          return (
            <div
              key={d.day}
              className="flex-1 h-full flex flex-col justify-end min-w-0"
              title={`${d.day} — ${unit(d.value)}`}
            >
              <div
                data-testid={testId}
                className="bg-accent-strong rounded-t-[4px]"
                style={{ height: `${heightPct}%`, minHeight: '2px' }}
              />
            </div>
          );
        })}
      </div>
      {data.length > 0 && (
        <div className="flex justify-between text-[10px] text-ink-muted">
          <span>{data[0].day}</span>
          <span>{data[data.length - 1].day}</span>
        </div>
      )}
    </div>
  );
}

/** People per Pacific week (#479), under the people-per-day strip: one row
 *  per week, the window's distinct total beside the table, and the note on
 *  why the weeks do not add up to it. */
export function PeoplePerWeekTable({ weeks, total }: { weeks: PeopleWeek[]; total: number }) {
  const C = PEOPLE_PANEL_COPY;
  return (
    <div data-testid="people-per-week">
      <div className="text-[11px] text-ink-muted uppercase tracking-wider mb-1">{C.perWeekHeading}</div>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-1">
        <table className="text-xs tabular-nums">
          <thead>
            <tr className="text-[11px] text-ink-muted uppercase tracking-wider">
              <th scope="col" className="text-left font-medium pb-1 pr-4">{C.weekColumn}</th>
              <th scope="col" className="text-right font-medium pb-1">{C.peopleColumn}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.weekStart} className="border-t border-line">
                <th scope="row" className="py-1 pr-4 text-left font-normal text-ink whitespace-nowrap">
                  {w.weekStart}
                  {w.partial && (
                    <>
                      {' '}
                      <span className="text-ink-muted">({C.partialWeek})</span>
                    </>
                  )}
                </th>
                <td className="py-1 text-right text-ink-strong font-semibold">{w.people.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="text-xs text-ink-strong font-semibold" data-testid="people-window-total">
          {C.windowTotal(total)}
        </div>
      </div>
      <p className="mt-1 text-[11px] text-ink-muted">{C.perWeekNote}</p>
    </div>
  );
}

/** "First seen in the last 30 days" (#479), under the people table: newest
 *  first seen first, names linking to the person view like the table's. */
export function NewcomersTable({ rows }: { rows: Newcomer[] }) {
  const C = PEOPLE_PANEL_COPY;
  return (
    <div data-testid="newcomers">
      <div className="text-[11px] text-ink-muted uppercase tracking-wider mb-1">{C.newcomersHeading}</div>
      <p className="mb-1 text-[11px] text-ink-muted">{C.newcomersNote}</p>
      {rows.length === 0 ? (
        <EmptyNote>{C.noNewcomers}</EmptyNote>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full max-w-xl text-xs tabular-nums">
            <thead>
              <tr className="text-[11px] text-ink-muted uppercase tracking-wider">
                <th scope="col" className="text-left font-medium pb-1">{C.nameColumn}</th>
                <th scope="col" className="text-right font-medium pb-1">{C.firstSeenColumn}</th>
                <th scope="col" className="text-right font-medium pb-1">{C.lastSeenColumn}</th>
                <th scope="col" className="text-right font-medium pb-1">{C.providerColumn}</th>
                <th scope="col" className="text-right font-medium pb-1">{C.sessionsColumn}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={`border-t border-line ${r.anonymous ? 'text-ink-muted' : 'text-ink'}`}>
                  <th scope="row" className="py-1 text-left font-normal" title={r.key}>
                    <Link to={personPath(r.personKey)} className="text-accent hover:underline">
                      {r.name}
                    </Link>
                  </th>
                  <td className="py-1 text-right whitespace-nowrap">{stampFormatter.format(r.firstSeen)}</td>
                  <td className="py-1 text-right whitespace-nowrap">{stampFormatter.format(r.lastSeen)}</td>
                  <td className="py-1 text-right">{r.provider ?? C.noProvider}</td>
                  <td className="py-1 text-right">{r.sessions.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Person chips on a grouped error / failure: a link into the person view
 *  when the row carries a keyable identity, plain text otherwise. */
export function PersonChips({ people, link = true }: { people: PersonRef[]; link?: boolean }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {people.map((p, i) => {
        const cls = 'px-1.5 py-0.5 border border-danger-line rounded-none text-[10px] font-mono';
        return p.key && link ? (
          <Link key={`${p.key}-${i}`} to={personPath(p.key)} className={`${cls} text-accent hover:underline`}>
            {p.label}
          </Link>
        ) : (
          <span key={`${p.label}-${i}`} className={`${cls} text-ink-muted`}>
            {p.label}
          </span>
        );
      })}
    </span>
  );
}

const NO_GROUPS: GroupNames = {};

/** Groove Sync sessions table (#542): one row per lead. Leader and followers
 *  link into the person view where the row carries a key. `groups` is the
 *  dashboard's band-name lookup (#547, `useGroupNames`); without it the Band
 *  cell shows the row's fallback label (code, else short id). */
export function GrooveSessionsTable({
  rows,
  link = true,
  groups = NO_GROUPS,
}: {
  rows: GrooveSessionRow[];
  link?: boolean;
  groups?: GroupNames;
}) {
  const person = (label: string, key: string | undefined, i: number) =>
    key && link ? (
      <Link key={`${key}-${i}`} to={personPath(key)} className="text-accent hover:underline">
        {label}
      </Link>
    ) : (
      <span key={`${label}-${i}`}>{label}</span>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-ink-muted">
            <th scope="col" className="text-left font-medium pb-1 whitespace-nowrap">When</th>
            <th scope="col" className="text-left font-medium pb-1">Leader</th>
            <th scope="col" className="text-left font-medium pb-1">Band</th>
            <th scope="col" className="text-left font-medium pb-1">First song</th>
            <th scope="col" className="text-left font-medium pb-1">Followers</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const band = grooveBandCell(r, groups);
            return (
            <tr key={r.key} className="border-t border-line text-ink align-top">
              {/* Day + time, not pacificTime's bare clock: the window
                  spans days, so "8:05 PM" alone is ambiguous. */}
              <td className="py-1 pr-3 whitespace-nowrap tabular-nums">{stampFormatter.format(r.at)}</td>
              <td className="py-1 pr-3 text-ink-strong">{person(r.leader, r.leaderKey, 0)}</td>
              {/* #547: the band's name once the groups lookup has it; the
                  id (and code) stay in the tooltip. A deleted band says so
                  with its short id after; the pre-lookup fallback is the
                  code or short id, which reads best in mono. */}
              <td className="py-1 pr-3" title={band.title}>
                <span className={band.kind === 'fallback' ? 'font-mono' : undefined}>{band.label}</span>
                {band.secondary && (
                  <>
                    {' '}
                    <span className="font-mono text-ink-muted">{band.secondary}</span>
                  </>
                )}
              </td>
              <td className="py-1 pr-3">
                {r.firstSong ? (
                  <div className="truncate max-w-[16rem]" title={r.firstSong}>
                    {r.firstSong}
                  </div>
                ) : (
                  // #547: the retired iOS app's groove_lead beacon carried no songTitle,
                  // so an iPad-led row explains its dash; a web lead's is bare.
                  <span title={r.leadPlatform === 'ios' ? DASHBOARD_COPY.firstSongNotSentByIpad : undefined}>—</span>
                )}
              </td>
              <td className="py-1">
                {r.participants.length === 0 ? (
                  <span className="text-ink-muted">none</span>
                ) : (
                  r.participants.map((label, i) => (
                    <span key={`${label}-${i}`}>
                      {i > 0 && ', '}
                      {person(label, r.participantKeys[i], i)}
                    </span>
                  ))
                )}
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Grouped client errors (#542): count, message, who, device and page. */
export function ErrorGroupList({ groups, link = true }: { groups: ClientErrorGroup[]; link?: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      {groups.map((g) => (
        <div
          key={g.key}
          data-testid="error-group"
          className="flex items-start gap-2 bg-danger-tint border border-danger-line rounded-none px-3 py-2"
        >
          {/* Status color never alone: it ships with a dot and the word "Error". */}
          <span aria-hidden="true" className="mt-1.5 w-1.5 h-1.5 shrink-0 rounded-full bg-danger" />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="text-xs text-ink-strong break-words">
                <span className="sr-only">Error: </span>
                {g.message}
              </div>
              <span
                className="shrink-0 px-1.5 py-0.5 border border-danger-line rounded-none text-[10px] font-mono text-ink-strong"
                title={`${g.count} report${g.count === 1 ? '' : 's'} of this error`}
              >
                ×{g.count}
              </span>
            </div>
            <div className="text-[11px] text-ink-muted tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{pacificTime(g.latest)}</span>
              {g.source && <span>· {g.source}</span>}
              <PersonChips people={g.people} link={link} />
            </div>
            {(g.devices.length > 0 || g.pages.length > 0) && (
              <div className="text-[11px] text-ink-muted break-words">
                {g.devices.join(', ')}
                {g.devices.length > 0 && g.pages.length > 0 ? ' · ' : ''}
                {g.pages.join(', ')}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Grouped PDF failures (#363, grouped in #542): song, kind chip, count,
 *  who, device and source. */
export function PdfFailureGroupList({ groups, link = true }: { groups: PdfFailureGroup[]; link?: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      {groups.map((g) => (
        <div
          key={g.key}
          data-testid="pdf-failure-group"
          className="flex items-start gap-2 bg-danger-tint border border-danger-line rounded-none px-3 py-2"
        >
          <span aria-hidden="true" className="mt-1.5 w-1.5 h-1.5 shrink-0 rounded-full bg-danger" />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="text-xs text-ink-strong break-words min-w-0 truncate" title={g.songTitle}>
                {g.songTitle}
              </div>
              <span className="shrink-0 inline-flex gap-1">
                <span className="px-1.5 py-0.5 border border-danger-line rounded-none text-[10px] font-mono text-ink-muted">
                  {g.label}
                </span>
                <span
                  className="px-1.5 py-0.5 border border-danger-line rounded-none text-[10px] font-mono text-ink-strong"
                  title={`${g.count} failure${g.count === 1 ? '' : 's'} of this kind on this song`}
                >
                  ×{g.count}
                </span>
              </span>
            </div>
            <div className="text-[11px] text-ink-muted tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>
                {pacificTime(g.latest)}
                {g.ms !== undefined ? ` · ${g.ms.toLocaleString()}ms` : ''}
                {g.sources.length > 0 ? ` · ${g.sources.join(', ')}` : ''}
              </span>
              <PersonChips people={g.people} link={link} />
            </div>
            {g.devices.length > 0 && (
              <div className="text-[11px] text-ink-muted">{g.devices.join(', ')}</div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Body of the Render on device panel: per-day counts, the top fallback
 *  reasons, and the bundle imports. The caller supplies the Panel frame. */
export function RenderOnDeviceBody({ data }: { data: RenderOnDevice }) {
  const C = RENDER_PANEL_COPY;
  return (
    <div className="flex flex-col gap-4" data-testid="render-on-device">
      {data.days.length === 0 ? (
        <EmptyNote>{C.empty}</EmptyNote>
      ) : (
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold text-ink-strong">{C.daysHeading}</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-ink-muted">
                  <th scope="col" className="text-left font-medium pb-1">{C.dayColumn}</th>
                  <th scope="col" className="text-right font-medium pb-1">{C.engravedColumn}</th>
                  <th scope="col" className="text-right font-medium pb-1">{C.fallbackColumn}</th>
                </tr>
              </thead>
              <tbody>
                {data.days.map((d) => (
                  <tr key={d.day} className="border-t border-line text-ink">
                    <td className="py-1 tabular-nums">{d.day}</td>
                    <td className="py-1 text-right tabular-nums">{d.engraved.toLocaleString()}</td>
                    <td className="py-1 text-right tabular-nums">{d.fallbacks.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-xs text-ink-muted">
            <span className="font-medium text-ink">{C.reasonsHeading}: </span>
            {data.topReasons.length === 0
              ? C.noFallbackReasons
              : data.topReasons.map((r, i) => (
                  <span key={r.reason}>
                    {i > 0 && ', '}
                    <span className="font-mono">{r.reason}</span> {r.count.toLocaleString()}
                  </span>
                ))}
          </div>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <h3 className="text-xs font-semibold text-ink-strong">{C.importsHeading}</h3>
        {data.imports.length === 0 ? (
          <EmptyNote>{C.noImports}</EmptyNote>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-ink-muted">
                  <th scope="col" className="text-left font-medium pb-1 whitespace-nowrap">{C.whenColumn}</th>
                  <th scope="col" className="text-left font-medium pb-1">{C.personColumn}</th>
                  <th scope="col" className="text-left font-medium pb-1">{C.releaseColumn}</th>
                  <th scope="col" className="text-left font-medium pb-1">{C.resultColumn}</th>
                  <th scope="col" className="text-right font-medium pb-1 whitespace-nowrap">{C.durationColumn}</th>
                </tr>
              </thead>
              <tbody>
                {data.imports.map((r) => (
                  <tr key={r.key} className="border-t border-line text-ink align-top">
                    <td className="py-1 pr-3 whitespace-nowrap tabular-nums">{stampFormatter.format(r.at)}</td>
                    <td className="py-1 pr-3 text-ink-strong">{r.person}</td>
                    <td className="py-1 pr-3 font-mono">{r.release}</td>
                    <td className={`py-1 pr-3 ${r.ok ? '' : 'text-danger'}`}>
                      {r.ok ? C.importResult(r.added, r.revised, r.skipped) : C.importFailed(r.errorKind ?? 'unknown')}
                    </td>
                    <td className="py-1 text-right tabular-nums whitespace-nowrap">{formatImportDuration(r.ms)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
