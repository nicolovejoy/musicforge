// The Errors panel's Copy control (#793): pick a window, copy every client
// error received in it as tab-separated text. Formatting is errorsCopyLogic.ts.
import { useState } from 'react';
import { choiceClasses } from '@/components/ui/choiceClasses';
import {
  COPY_ROW_CAP,
  COPY_WINDOWS,
  DEFAULT_COPY_WINDOW,
  ERRORS_COPY,
  copyWindowMs,
  formatErrorsForCopy,
  type CopyWindowKey,
} from './errorsCopyLogic';
import { fetchClientErrorsSince } from './useDashboardStreams';
import type { ClientErrorDoc } from './usageDashboardLogic';

type CopyStatus =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'done'; text: string }
  | { kind: 'failed'; text: string };

export function ErrorsCopyControl({
  names,
  fetchErrors = fetchClientErrorsSince,
}: {
  names: Record<string, string>;
  /** Injected by tests; the real read is one Firestore query. */
  fetchErrors?: (since: Date, cap: number) => Promise<ClientErrorDoc[]>;
}) {
  const [windowKey, setWindowKey] = useState<CopyWindowKey>(DEFAULT_COPY_WINDOW);
  const [status, setStatus] = useState<CopyStatus>({ kind: 'idle' });

  async function copy() {
    setStatus({ kind: 'busy' });
    const now = Date.now();
    const windowMs = copyWindowMs(windowKey);
    let rows: ClientErrorDoc[];
    try {
      rows = await fetchErrors(new Date(now - windowMs), COPY_ROW_CAP);
    } catch {
      setStatus({ kind: 'failed', text: ERRORS_COPY.fetchFailed });
      return;
    }
    const { text, count } = formatErrorsForCopy(rows, names, now, windowMs);
    if (count === 0) {
      setStatus({ kind: 'done', text: ERRORS_COPY.empty });
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setStatus({ kind: 'failed', text: ERRORS_COPY.clipboardRefused });
      return;
    }
    setStatus({ kind: 'done', text: ERRORS_COPY.copied(count, rows.length >= COPY_ROW_CAP) });
  }

  return (
    <div className="flex flex-wrap items-center gap-2 mb-2">
      <div role="group" aria-label={ERRORS_COPY.windowLabel} className="flex gap-1">
        {COPY_WINDOWS.map((w) => (
          <button
            key={w.key}
            type="button"
            onClick={() => setWindowKey(w.key)}
            aria-pressed={windowKey === w.key}
            className={`px-2 py-1 text-xs border-2 rounded-none ${choiceClasses(windowKey === w.key)}`}
          >
            {w.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={copy}
        disabled={status.kind === 'busy'}
        className="px-2 py-1 text-xs border-2 rounded-none border-line bg-transparent text-ink hover:bg-surface disabled:opacity-60"
      >
        {status.kind === 'busy' ? ERRORS_COPY.copying : ERRORS_COPY.copy}
      </button>
      {status.kind === 'done' && (
        <span role="status" className="text-xs text-ink-muted">
          {status.text}
        </span>
      )}
      {status.kind === 'failed' && (
        <span role="alert" className="text-xs text-danger font-semibold">
          {status.text}
        </span>
      )}
    </div>
  );
}
