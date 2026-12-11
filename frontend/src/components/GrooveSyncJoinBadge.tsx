import { PiBroadcastFill } from 'react-icons/pi';
import type { GrooveSyncSession } from '@/services/grooveSyncService';
import { JOIN_BADGE_TAP_CLASS, joinBadgeAriaLabel, joinBadgeLabel, joinBadgeTopClass, type JoinBadgeState } from './joinBadgeLogic';

interface GrooveSyncJoinBadgeProps {
  state: Exclude<JoinBadgeState, null>;
  onFollow: (session: GrooveSyncSession) => void;
  /** Multi-leader: go where every leader is listed (Home). */
  onChoose: () => void;
  /** True while a chart is open. Moves the badge below the viewer's toolbar
   *  pill (24 to 92px below the safe area; `joinBadgeTopClass`) instead of
   *  the `top-14` slot used elsewhere, under the fixed TopNav (#382
   *  follow-up). */
  inViewer: boolean;
}

/** #382: a small semi-opaque capsule. Two vertical slots depending on
 *  context: under the top nav on ordinary pages, or below the toolbar pill
 *  inside the chart viewer so the two do not overlap. It has no dismiss
 *  control on purpose — it is a view of live sessions, and it never covers
 *  the chart the way the old modal did. */
export function GrooveSyncJoinBadge({ state, onFollow, onChoose, inViewer }: GrooveSyncJoinBadgeProps) {
  const handleClick = () => {
    if (state.kind === 'single') onFollow(state.session);
    else onChoose();
  };
  return (
    <div
      className={`fixed ${joinBadgeTopClass(inViewer)} left-0 right-0 z-50 flex justify-center pt-[env(safe-area-inset-top)] pointer-events-none`}
    >
      <button
        type="button"
        onClick={handleClick}
        aria-label={joinBadgeAriaLabel(state)}
        data-testid="groove-join-badge"
        className={`pointer-events-auto mx-4 flex items-center gap-2 px-4 py-2.5 ${JOIN_BADGE_TAP_CLASS} bg-black/60 hover:bg-black/75 backdrop-blur-md rounded-full shadow-lg text-white transition-colors`}
      >
        <PiBroadcastFill className="text-green-300 flex-shrink-0" />
        <span>{joinBadgeLabel(state)}</span>
      </button>
    </div>
  );
}
