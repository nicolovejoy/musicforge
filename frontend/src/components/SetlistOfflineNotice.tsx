import { PiArrowClockwiseBold, PiCloudSlashBold } from 'react-icons/pi';
import { SETLIST_OFFLINE_BODY, SETLIST_OFFLINE_RETRY, SETLIST_OFFLINE_TITLE } from './setlistOfflineCopy';

/**
 * /setlist/:id offline, with no copy of the setlist on the device. Shown in
 * place of the setlist rather than leaving the route (see setlistRouteLogic).
 * Same shape as Browse's CatalogUnavailable.
 */
export function SetlistOfflineNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="status" className="py-20 text-center">
      <PiCloudSlashBold className="mx-auto mb-4 h-10 w-10 text-danger" aria-hidden="true" />
      <p className="text-xl text-ink-strong">{SETLIST_OFFLINE_TITLE}</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-ink-muted">{SETLIST_OFFLINE_BODY}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-6 inline-flex items-center gap-2 rounded-full border border-line-strong px-5 py-2.5 text-sm font-medium text-ink-strong transition-colors hover:bg-surface-hover"
      >
        <PiArrowClockwiseBold aria-hidden="true" />
        {SETLIST_OFFLINE_RETRY}
      </button>
    </div>
  );
}
