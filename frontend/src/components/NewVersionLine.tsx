import { useSyncExternalStore } from 'react';
import { isNewVersionReady, subscribeNewVersionReady } from '@/services/newVersionStatus';
import { NEW_VERSION_COPY } from './newVersionCopy';

/**
 * One quiet line: a newer build has arrived while this page keeps the old one.
 * Mounted on Home and in Settings only, in the page's flow, never over a chart.
 * Reads the store module alone, so a test of either page needs no service worker.
 */
export function NewVersionLine({ className = '' }: { className?: string }) {
  const ready = useSyncExternalStore(subscribeNewVersionReady, isNewVersionReady);
  if (!ready) return null;
  return (
    <p role="status" data-testid="new-version-line" className={`text-sm text-ink-muted ${className}`.trim()}>
      <span>{NEW_VERSION_COPY.line}</span>{' '}
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="text-ink-muted underline underline-offset-2 hover:text-accent transition-colors"
      >
        {NEW_VERSION_COPY.reload}
      </button>
    </p>
  );
}
