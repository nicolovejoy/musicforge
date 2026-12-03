// The dashboard Errors panel's Copy control (#793): every client error in a
// chosen window as plain text, one tab-separated row per error, newest first,
// ungrouped — for pasting into a chat or an issue. Pure, so the panel stays a
// thin shell. Reader-facing strings live in ERRORS_COPY below (the repo has no
// copy module; see grooveSyncFollowerCopy.ts).
import { errorPage, platformDeviceLabel, type ClientErrorDoc } from './usageDashboardLogic';

const HOUR_MS = 60 * 60 * 1000;

export const COPY_WINDOWS = [
  { key: '1h', label: '1h', ms: HOUR_MS },
  { key: '12h', label: '12h', ms: 12 * HOUR_MS },
  { key: '24h', label: '24h', ms: 24 * HOUR_MS },
  { key: '7d', label: '7d', ms: 7 * 24 * HOUR_MS },
] as const;

export type CopyWindowKey = (typeof COPY_WINDOWS)[number]['key'];

export const DEFAULT_COPY_WINDOW: CopyWindowKey = '12h';

/** Firestore caps a query's `limit` at 10,000; a copy never needs that many. */
export const COPY_ROW_CAP = 5000;

export function copyWindowMs(key: CopyWindowKey): number {
  return COPY_WINDOWS.find((w) => w.key === key)!.ms;
}

export const ERRORS_COPY = {
  windowLabel: 'Copy window',
  copy: 'Copy',
  copying: 'Copying…',
  copied: (n: number, capped: boolean) =>
    `Copied ${n} error${n === 1 ? '' : 's'}${capped ? ' (the newest; the window holds more)' : ''}`,
  empty: 'No errors in this window',
  fetchFailed: "Couldn't load the errors to copy",
  clipboardRefused: 'The browser refused the clipboard',
} as const;

/** Rows received at or after `now - windowMs`, newest first. */
export function errorsInWindow(errors: ClientErrorDoc[], now: number, windowMs: number): ClientErrorDoc[] {
  const cutoff = now - windowMs;
  return errors
    .filter((e) => e.receivedAt.getTime() >= cutoff)
    .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
}

const PACIFIC_STAMP = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'short',
});

/** `2026-10-19 20:30:05 PDT` — Pacific, never a UTC slice. */
export function pacificStamp(d: Date): string {
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    PACIFIC_STAMP.formatToParts(d).find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')} ${part('timeZoneName')}`;
}

/** One field per cell: a tab or newline inside it would break the row. */
export function cell(value: string | undefined): string {
  return (value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

function who(e: ClientErrorDoc, names: Record<string, string>): string {
  const uid = e.uid?.trim();
  if (uid) return names[uid]?.trim() || uid;
  const claimed = e.claimedUid?.trim();
  return claimed ? `${claimed} (unverified)` : 'anonymous';
}

const groupKey = (e: ClientErrorDoc) => `${e.message}\n${e.source ?? ''}`;

/**
 * The clipboard text for a window: time, message, name or uid, platform,
 * route, count — tab-separated, newest first. `count` is how many reports in
 * the window share the row's message + source (the panel's grouping key).
 */
export function formatErrorsForCopy(
  errors: ClientErrorDoc[],
  names: Record<string, string>,
  now: number,
  windowMs: number
): { text: string; count: number } {
  const rows = errorsInWindow(errors, now, windowMs);
  const counts = new Map<string, number>();
  for (const e of rows) counts.set(groupKey(e), (counts.get(groupKey(e)) ?? 0) + 1);
  const text = rows
    .map((e) =>
      [
        pacificStamp(e.receivedAt),
        cell(e.message),
        cell(who(e, names)),
        cell(platformDeviceLabel({ platform: e.platform, userAgent: e.userAgent })),
        cell(errorPage(e.url)),
        String(counts.get(groupKey(e))),
      ].join('\t')
    )
    .join('\n');
  return { text, count: rows.length };
}
