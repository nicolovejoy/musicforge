// Pure logic behind the "Render on device" dashboard panel: engraved-here
// opens, server fallbacks and their reasons per Pacific day, and the bundle
// imports. Rows come from the dashboard's own telemetry stream; nothing here
// reads Firestore.
import { groovePersonLabel, pacificDay, type TelemetryDoc } from './usageDashboardLogic';

export interface RenderDay {
  /** Pacific calendar day, YYYY-MM-DD. */
  day: string;
  engraved: number;
  fallbacks: number;
}

export interface ReasonCount {
  reason: string;
  count: number;
}

export interface ImportRow {
  key: string;
  at: Date;
  person: string;
  release: string;
  ok: boolean;
  added: number;
  revised: number;
  skipped: number;
  /** Whole milliseconds, or undefined when the row carried none. */
  ms: number | undefined;
  /** Failure kind, for a failed import. */
  errorKind: string | undefined;
}

export interface RenderOnDevice {
  days: RenderDay[];
  /** Window totals. */
  engraved: number;
  fallbacks: number;
  /** The most common fallback reasons in the window, at most three. */
  topReasons: ReasonCount[];
  imports: ImportRow[];
}

export const TOP_REASONS = 3;

function num(value: string | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Ranked by count, then by reason name so ties are stable. */
export function topFallbackReasons(rows: Pick<TelemetryDoc, 'reason'>[], limit = TOP_REASONS): ReasonCount[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const reason = r.reason?.trim() || 'unknown';
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
    .slice(0, limit);
}

/** "5 m 12 s", "40 s", "—" when the row carried no duration. */
export function formatImportDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m} m ${s} s` : `${s} s`;
}

/** Imports, newest first. The person is `groovePersonLabel`, so rows must be
 *  name-enriched first (the dashboard's `recent` already is). */
export function importRows(docs: TelemetryDoc[]): ImportRow[] {
  return docs
    .filter((d) => d.event === 'bundle_import_done' || d.event === 'bundle_import_failed')
    .map((d, i): ImportRow => {
      const ok = d.event === 'bundle_import_done';
      return {
        key: `${d.receivedAt.getTime()}-${i}`,
        at: d.receivedAt,
        person: groovePersonLabel(d),
        release: d.release?.trim() || '—',
        ok,
        added: num(d.added),
        revised: num(d.revised),
        skipped: num(d.skipped),
        ms: d.ms === undefined || d.ms === '' || !Number.isFinite(Number(d.ms)) ? undefined : Number(d.ms),
        errorKind: ok ? undefined : d.errorKind?.trim() || 'unknown',
      };
    })
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

export function renderOnDevice(docs: TelemetryDoc[]): RenderOnDevice {
  const byDay = new Map<string, RenderDay>();
  const dayOf = (d: TelemetryDoc) => {
    const day = pacificDay(d.receivedAt);
    let row = byDay.get(day);
    if (!row) byDay.set(day, (row = { day, engraved: 0, fallbacks: 0 }));
    return row;
  };
  const fallbackRows: TelemetryDoc[] = [];
  let engraved = 0;
  for (const d of docs) {
    if (d.event === 'pdf_load_ok' && d.engravedHere === true) {
      dayOf(d).engraved++;
      engraved++;
    } else if (d.event === 'engrave_fallback') {
      dayOf(d).fallbacks++;
      fallbackRows.push(d);
    }
  }
  return {
    // Newest day first.
    days: [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day)),
    engraved,
    fallbacks: fallbackRows.length,
    topReasons: topFallbackReasons(fallbackRows),
    imports: importRows(docs),
  };
}
