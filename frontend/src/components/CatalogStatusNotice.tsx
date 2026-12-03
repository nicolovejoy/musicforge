/**
 * The two things #291 says out loud: "you are looking at cached data" and
 * "there is nothing to look at".
 *
 * Both are thin shells over `catalogStatusLogic` — the wording and the decision
 * of whether to speak at all are pure and pinned by tests there, because a
 * banner that claims cached data in a session that has none would be a
 * reassuring lie, which is precisely the failure this slice removes.
 */
import { PiCloudSlashBold, PiArrowClockwiseBold } from 'react-icons/pi';
import { catalogOutageNotice, type CatalogStatus } from '@/hooks/catalogStatusLogic';
import { RECONNECT_STRIPE_TEXT } from '@/storage/driveReconnectLogic';

interface CatalogOutageBannerProps {
  status: CatalogStatus;
  onRetry: () => void;
  retrying: boolean;
}

/**
 * A non-fatal stripe above the page content. In normal flow rather than fixed,
 * so it can never cover a chart: every viewer is an overlay above `<main>`.
 *
 * No dismiss control on purpose — it disappears the moment a fetch succeeds,
 * and while it is up the statement it makes is still true.
 */
export function CatalogOutageBanner({ status, onRetry, retrying }: CatalogOutageBannerProps) {
  const notice = catalogOutageNotice(status);
  if (!notice) return null;

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-danger-line bg-danger-tint px-4 py-2.5 text-sm print:hidden"
    >
      <PiCloudSlashBold className="flex-shrink-0 text-danger" aria-hidden="true" />
      <span className="flex-1 min-w-[12rem] text-ink">{notice.message}</span>
      <button
        onClick={onRetry}
        disabled={retrying}
        className="flex-shrink-0 rounded-full border border-line-strong px-3 py-1 text-xs font-medium text-ink-strong transition-colors hover:bg-surface-hover disabled:opacity-60"
      >
        {retrying ? 'Retrying…' : 'Retry'}
      </button>
    </div>
  );
}

interface CatalogUnavailableProps {
  onRetry: () => void;
  retrying: boolean;
}

/**
 * Browse with an empty catalog and a dead backend.
 *
 * Before #291 this rendered `useSongBrowser`'s `isLoading` spinner — which is
 * `catalog.length === 0` — so a failed first load spun forever with no message
 * and no way out. An explicit dead end with a retry is strictly better than an
 * animation that is lying about being in progress.
 */
export function CatalogUnavailable({ onRetry, retrying }: CatalogUnavailableProps) {
  return (
    <div className="py-20 text-center">
      <PiCloudSlashBold className="mx-auto mb-4 h-10 w-10 text-danger" aria-hidden="true" />
      <p className="text-xl text-ink-strong">Can&apos;t reach the server</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-ink-muted">
        The song list is downloaded from the server, and this device has no saved copy yet.
        Charts saved offline are matched against that list, so they may not open until it loads.
      </p>
      <button
        onClick={onRetry}
        disabled={retrying}
        className="mt-6 inline-flex items-center gap-2 rounded-full border border-line-strong px-5 py-2.5 text-sm font-medium text-ink-strong transition-colors hover:bg-surface-hover disabled:opacity-60"
      >
        <PiArrowClockwiseBold aria-hidden="true" />
        {retrying ? 'Retrying…' : 'Try again'}
      </button>
    </div>
  );
}

/**
 * #476: the user's own Drive charts failed to list. The shared catalog is
 * unaffected, so this is a stripe, not a dead end. Same shape as the outage
 * banner so the two stack cleanly when both are up.
 */
export function DriveListFailedBanner({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  if (!error) return null;
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-danger-line bg-danger-tint px-4 py-2.5 text-sm print:hidden"
    >
      <PiCloudSlashBold className="flex-shrink-0 text-danger" aria-hidden="true" />
      <span className="flex-1 min-w-[12rem] text-ink">Couldn&apos;t load your Drive charts. Your shared charts are still here.</span>
      <button
        onClick={onRetry}
        className="flex-shrink-0 rounded-full border border-line-strong px-3 py-1 text-xs font-medium text-ink-strong transition-colors hover:bg-surface-hover"
      >
        Retry
      </button>
    </div>
  );
}

/**
 * #481: the device remembers a Drive connection but the silent token refresh
 * failed (Safari/ITP, lapsed Google session). Nothing was disconnected; an
 * interactive Connect fixes it. Until then the user's Drive charts and drafts
 * are hidden and SongForge refuses to create a draft anywhere else. Same
 * stripe shape as the two above.
 */
export function DriveReconnectBanner({ show, connecting, error, onConnect }: {
  show: boolean; connecting: boolean; error: string | null; onConnect: () => void;
}) {
  if (!show) return null;
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-danger-line bg-danger-tint px-4 py-2.5 text-sm print:hidden"
    >
      <PiCloudSlashBold className="flex-shrink-0 text-danger" aria-hidden="true" />
      <span className="flex-1 min-w-[12rem] text-ink">{RECONNECT_STRIPE_TEXT}</span>
      <button
        onClick={onConnect}
        disabled={connecting}
        className="flex-shrink-0 rounded-full border border-line-strong px-3 py-1 text-xs font-medium text-ink-strong transition-colors hover:bg-surface-hover disabled:opacity-60"
      >
        {connecting ? 'Connecting…' : 'Connect Google Drive'}
      </button>
      {error && <span role="alert" className="w-full text-xs text-danger">{error}</span>}
    </div>
  );
}
