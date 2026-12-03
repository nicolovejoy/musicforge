// Dashboard drill-down (#399): the rows behind a person in the People table
// and behind a timing bucket in Chart load times, and their plain-text copies.
// Pure, so the components stay thin shells. Identity is `activityKey`, the
// rule the People table groups on; a bucket is a `pdfLatencyRows` source row
// and takes exactly the rows its p50/p95 were computed from. Reader-facing
// words are in DRILL_DOWN_COPY (dashboardShared.ts). Times are Pacific
// (`pacificStamp`, Intl.DateTimeFormat), never a UTC slice.
import { DRILL_DOWN_COPY } from './dashboardShared';
import { cell, pacificStamp } from './errorsCopyLogic';
import {
  activityKey,
  beaconMs,
  classifyBrowser,
  docPlatform,
  formatMs,
  percentile,
  personSongs,
  platformDeviceLabel,
  type BrowserLabel,
  type PdfLatencyRow,
  type TelemetryDoc,
} from './usageDashboardLogic';

/** A person's detail lists this many of their newest rows. */
export const PERSON_RECENT_ROWS = 20;
/** A bucket's detail lists this many of its newest rows; the rest are a count. */
export const BUCKET_ROW_CAP = 50;
/** Characters of an anonId shown: a whole device id never reaches the UI. */
const DEVICE_ID_CHARS = 8;

export interface PersonDetailSong {
  title: string;
  opens: number;
  /** Distinct concertKey values on the opens, first-seen order. */
  keys: string[];
}

export interface PersonDetailDevice {
  deviceId: string;
  /** First characters of the id, for display. */
  short: string;
  /** `platformDeviceLabel` of the device's newest row. */
  label: string;
  /** Web devices only; the iPad app has no browser. */
  browser: BrowserLabel | undefined;
  /** This person's rows from the device (a shared device counts only theirs). */
  rows: number;
  lastSeen: Date;
}

export interface PersonDetailRow {
  at: Date;
  event: TelemetryDoc['event'];
  song: string;
  key: string;
}

export interface PersonDetail {
  songs: PersonDetailSong[];
  instruments: { instrumentId: string; count: number }[];
  devices: PersonDetailDevice[];
  /** The person's pdf_load_ok rows with a numeric `ms`; null when there are none. */
  timings: { count: number; p50Ms: number; p95Ms: number } | null;
  /** Newest first, at most PERSON_RECENT_ROWS. */
  recent: PersonDetailRow[];
  /** All of the person's rows in `weekRows`, so the list can say it is a slice. */
  totalRows: number;
}

/**
 * One person's detail. `key` is the People row's `activityKey`. `weekRows` is
 * the platform-filtered 30d stream already cut to the window and name-enriched
 * (songs, instruments, devices and recent rows come from it); `loadRows` is
 * the 48h stream, the only one that carries pdf_load_ok. Rows join to the
 * person by `activityKey`, as the table does.
 */
export function personDetail(weekRows: TelemetryDoc[], loadRows: TelemetryDoc[], key: string): PersonDetail {
  // A signin_done row (#815) supplies the newcomers list's provider only.
  const mine = weekRows.filter((d) => d.event !== 'signin_done' && activityKey(d) === key);

  const instruments = new Map<string, number>();
  const devices = new Map<string, PersonDetailDevice>();
  for (const d of mine) {
    const instrumentId = d.instrumentId?.trim();
    if (instrumentId) instruments.set(instrumentId, (instruments.get(instrumentId) ?? 0) + 1);

    const deviceId = d.anonId?.trim();
    if (!deviceId) continue;
    const seen = devices.get(deviceId);
    if (!seen) {
      devices.set(deviceId, {
        deviceId,
        short: deviceId.slice(0, DEVICE_ID_CHARS),
        label: platformDeviceLabel(d),
        browser: docPlatform(d) === 'web' ? classifyBrowser(d.userAgent) : undefined,
        rows: 1,
        lastSeen: d.receivedAt,
      });
    } else {
      seen.rows++;
      if (d.receivedAt.getTime() > seen.lastSeen.getTime()) {
        seen.lastSeen = d.receivedAt;
        seen.label = platformDeviceLabel(d);
        seen.browser = docPlatform(d) === 'web' ? classifyBrowser(d.userAgent) : undefined;
      }
    }
  }

  const loadMs = loadRows
    .filter((d) => d.event === 'pdf_load_ok' && activityKey(d) === key)
    .flatMap((d) => {
      const ms = beaconMs(d.ms);
      return ms === undefined ? [] : [ms];
    })
    .sort((a, b) => a - b);

  return {
    songs: personSongs(mine).map(({ title, opens, keys }) => ({ title, opens, keys })),
    instruments: Array.from(instruments, ([instrumentId, count]) => ({ instrumentId, count })).sort(
      (a, b) => b.count - a.count || a.instrumentId.localeCompare(b.instrumentId)
    ),
    devices: Array.from(devices.values()).sort(
      (a, b) =>
        b.rows - a.rows || b.lastSeen.getTime() - a.lastSeen.getTime() || a.deviceId.localeCompare(b.deviceId)
    ),
    timings:
      loadMs.length === 0
        ? null
        : { count: loadMs.length, p50Ms: percentile(loadMs, 50), p95Ms: percentile(loadMs, 95) },
    recent: [...mine]
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      .slice(0, PERSON_RECENT_ROWS)
      .map((d) => ({
        at: d.receivedAt,
        event: d.event,
        song: d.songTitle?.trim() ?? '',
        key: d.concertKey?.trim() ?? '',
      })),
    totalRows: mine.length,
  };
}

export interface BucketRow {
  at: Date;
  song: string;
  source: PdfLatencyRow['source'];
  /** The beacon's own status when it carries one, else engraved here, cached or compiled. */
  status: string;
  ms: number;
}

export interface LatencyBucket {
  /** Every row behind the bucket's p50 and p95, newest first. */
  rows: BucketRow[];
  /** The first BUCKET_ROW_CAP of `rows`. */
  shown: BucketRow[];
  total: number;
  /** Rows past the cap. */
  more: number;
  p50Ms: number;
  p95Ms: number;
}

function loadStatus(d: TelemetryDoc): string {
  const status = d.status?.trim();
  if (status) return status;
  // Before `cached`: an engraved cold open also sends cached='false'.
  if (d.engravedHere === true) return DRILL_DOWN_COPY.statusEngraved;
  if (d.cached === 'false') return DRILL_DOWN_COPY.statusCompiled;
  if (d.cached === 'true') return DRILL_DOWN_COPY.statusCached;
  return DRILL_DOWN_COPY.noStatus;
}

/**
 * The pdf_load_ok rows behind one Chart load times row: the same filter
 * `pdfLatencyRows` applies (event, source, a numeric `ms`), newest first.
 * An empty bucket has NaN percentiles, as `percentile` returns for no data.
 */
export function latencyBucketRows(docs: TelemetryDoc[], source: PdfLatencyRow['source']): LatencyBucket {
  const rows: BucketRow[] = [];
  for (const d of docs) {
    if (d.event !== 'pdf_load_ok' || d.source !== source) continue;
    const ms = beaconMs(d.ms);
    if (ms === undefined) continue;
    rows.push({
      at: d.receivedAt,
      song: d.songTitle?.trim() || DRILL_DOWN_COPY.unknownSong,
      source,
      status: loadStatus(d),
      ms,
    });
  }
  rows.sort((a, b) => b.at.getTime() - a.at.getTime());
  const sorted = rows.map((r) => r.ms).sort((a, b) => a - b);
  return {
    rows,
    shown: rows.slice(0, BUCKET_ROW_CAP),
    total: rows.length,
    more: Math.max(0, rows.length - BUCKET_ROW_CAP),
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
  };
}

const line = (...fields: (string | undefined)[]): string =>
  fields
    .filter((f): f is string => f !== undefined)
    .map((f) => cell(f))
    .join('\t');

/**
 * A person's detail as plain text, one tab-separated row per line, the shape
 * of the Errors copy (#793): the name, then songs, instruments, devices, the
 * load timings and the recent rows.
 */
export function formatPersonDetailForCopy(name: string, detail: PersonDetail): string {
  const c = DRILL_DOWN_COPY;
  const lines = [line(name)];
  for (const s of detail.songs) {
    lines.push(line(c.copySong, s.title, c.opens(s.opens), s.keys.length > 0 ? c.keys(s.keys) : c.noKey));
  }
  for (const i of detail.instruments) lines.push(line(c.copyInstrument, i.instrumentId, String(i.count)));
  for (const d of detail.devices) lines.push(line(c.copyDevice, d.short, d.label, d.browser, c.rows(d.rows)));
  lines.push(
    detail.timings
      ? line(
          c.copyChartLoad,
          c.opens(detail.timings.count),
          c.p50(formatMs(detail.timings.p50Ms)),
          c.p95(formatMs(detail.timings.p95Ms))
        )
      : line(c.copyChartLoad, c.copyChartLoadNone)
  );
  for (const r of detail.recent) lines.push(line(c.copyRow, pacificStamp(r.at), r.event, r.song, r.key));
  return lines.join('\n');
}

/**
 * A bucket as plain text: a summary line, then EVERY row behind it, newest
 * first (the on-screen cap is for reading; a copy is for pasting).
 */
export function formatBucketForCopy(source: PdfLatencyRow['source'], bucket: LatencyBucket): string {
  const c = DRILL_DOWN_COPY;
  const lines = [
    line(c.copyBucketTitle, source, c.opens(bucket.total), c.p50(formatMs(bucket.p50Ms)), c.p95(formatMs(bucket.p95Ms))),
  ];
  for (const r of bucket.rows) lines.push(line(pacificStamp(r.at), r.song, r.source, r.status, formatMs(r.ms)));
  return lines.join('\n');
}
