// Dashboard drill-down (#399): the detail block under a People row and under
// a Chart load times row. Thin shells over dashboardDrillDownLogic.ts; every
// reader-facing word is in DRILL_DOWN_COPY. Each block has a heading naming
// the person or the bucket, and a "Copy as text" button (the Errors copy's
// shape, #793).
import { useId, useMemo, useState } from 'react';
import { DRILL_DOWN_COPY } from './dashboardShared';
import {
  formatBucketForCopy,
  formatPersonDetailForCopy,
  latencyBucketRows,
  personDetail,
} from './dashboardDrillDownLogic';
import { pacificStamp } from './errorsCopyLogic';
import { formatMs, type PdfLatencyRow, type TelemetryDoc } from './usageDashboardLogic';

function CopyAsText({ getText }: { getText: () => string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'refused'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(getText());
      setStatus('copied');
    } catch {
      setStatus('refused');
    }
  }
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={copy}
        className="px-2 py-1 text-xs border-2 rounded-none border-line bg-transparent text-ink hover:bg-surface"
      >
        {DRILL_DOWN_COPY.copy}
      </button>
      {status === 'copied' && (
        <span role="status" className="text-xs text-ink-muted">
          {DRILL_DOWN_COPY.copied}
        </span>
      )}
      {status === 'refused' && (
        <span role="alert" className="text-xs text-danger font-semibold">
          {DRILL_DOWN_COPY.clipboardRefused}
        </span>
      )}
    </div>
  );
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return <h4 className="text-[11px] font-normal text-ink-muted uppercase tracking-wider">{children}</h4>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-ink-muted">{children}</p>;
}

/**
 * One person's detail. `weekRows` is the People table's own rows (30d,
 * platform-filtered, name-enriched); `loadRows` the 48h stream's, the only
 * one with load timings.
 */
export function PersonDetailBlock({
  personKey,
  name,
  weekRows,
  loadRows,
}: {
  personKey: string;
  name: string;
  weekRows: TelemetryDoc[];
  loadRows: TelemetryDoc[];
}) {
  const c = DRILL_DOWN_COPY;
  const detail = useMemo(() => personDetail(weekRows, loadRows, personKey), [weekRows, loadRows, personKey]);
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 py-2 text-xs text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-sm font-semibold text-ink-strong">
          {c.personHeading(name)}
        </h3>
        <CopyAsText getText={() => formatPersonDetailForCopy(name, detail)} />
      </div>

      <div className="flex flex-col gap-1">
        <SubHeading>{c.songsHeading}</SubHeading>
        {detail.songs.length === 0 ? (
          <Empty>{c.noSongs}</Empty>
        ) : (
          <ul>
            {detail.songs.map((s) => (
              <li key={s.title}>
                <span className="text-ink-strong">{s.title}</span> · {c.opens(s.opens)} ·{' '}
                {s.keys.length > 0 ? c.keys(s.keys) : c.noKey}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <SubHeading>{c.instrumentsHeading}</SubHeading>
        {detail.instruments.length === 0 ? (
          <Empty>{c.noInstruments}</Empty>
        ) : (
          <ul>
            {detail.instruments.map((i) => (
              <li key={i.instrumentId}>
                {i.instrumentId} · {i.count.toLocaleString()}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <SubHeading>{c.devicesHeading}</SubHeading>
        {detail.devices.length === 0 ? (
          <Empty>{c.noDevices}</Empty>
        ) : (
          <ul>
            {detail.devices.map((d) => (
              <li key={d.deviceId}>
                <span className="text-ink-strong">{d.short}</span> · {d.label}
                {d.browser ? ` · ${d.browser}` : ''} · {c.rows(d.rows)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <SubHeading>{c.timingsHeading}</SubHeading>
        {detail.timings ? (
          <p>
            {c.opens(detail.timings.count)} · {c.p50(formatMs(detail.timings.p50Ms))} · {c.p95(formatMs(detail.timings.p95Ms))}
          </p>
        ) : (
          <Empty>{c.noTimings}</Empty>
        )}
        <Empty>{c.timingsNote}</Empty>
      </div>

      <div className="flex flex-col gap-1">
        <SubHeading>{c.recentHeading(detail.recent.length)}</SubHeading>
        <ol className="tabular-nums">
          {detail.recent.map((r, i) => (
            <li key={`${r.at.getTime()}-${i}`}>
              {pacificStamp(r.at)} · {r.event}
              {r.song ? ` · ${r.song}` : ''}
              {r.key ? ` · ${r.key}` : ''}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** The rows behind one Chart load times row, newest first, capped. */
export function LatencyBucketBlock({
  source,
  docs,
}: {
  source: PdfLatencyRow['source'];
  docs: TelemetryDoc[];
}) {
  const c = DRILL_DOWN_COPY;
  const bucket = useMemo(() => latencyBucketRows(docs, source), [docs, source]);
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 py-2 text-xs text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-sm font-semibold text-ink-strong">
          {c.bucketHeading(source)}
        </h3>
        <CopyAsText getText={() => formatBucketForCopy(source, bucket)} />
      </div>
      <ol className="tabular-nums">
        {bucket.shown.map((r, i) => (
          <li key={`${r.at.getTime()}-${i}`}>
            {pacificStamp(r.at)} · <span className="text-ink-strong">{r.song}</span> · {r.source} ·{' '}
            {r.status} · {formatMs(r.ms)}
          </li>
        ))}
      </ol>
      {bucket.more > 0 && <p className="text-ink-muted">{c.more(bucket.more)}</p>}
    </section>
  );
}
