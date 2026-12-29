import { PiBroadcastFill, PiXBold } from 'react-icons/pi';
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
  /** #178: put the offer away until one of its leaders starts a new session. */
  onDismiss: () => void;
  /** The dismiss button's name (`dismissOfferLabel`). */
  dismissLabel: string;
}

/** #382: a small semi-opaque capsule. Two vertical slots depending on
 *  context: under the top nav on ordinary pages, or below the toolbar pill
 *  inside the chart viewer so the two do not overlap. #178: it sits over the
 *  chart of someone who is playing, so it has a dismiss; the capsule stays
 *  translucent, and Follow stays in the session control (#179). */
export function GrooveSyncJoinBadge({ state, onFollow, onChoose, inViewer, onDismiss, dismissLabel }: GrooveSyncJoinBadgeProps) {
  const handleClick = () => {
    if (state.kind === 'single') onFollow(state.session);
    else onChoose();
  };
  return (
    <div
      className={`fixed ${joinBadgeTopClass(inViewer)} left-0 right-0 z-50 flex justify-center pt-[env(safe-area-inset-top)] pointer-events-none`}
    >
      <div className="pointer-events-auto mx-4 flex items-center bg-black/60 backdrop-blur-md rounded-full shadow-lg text-white">
        <button
          type="button"
          onClick={handleClick}
          aria-label={joinBadgeAriaLabel(state)}
          data-testid="groove-join-badge"
          className={`flex items-center gap-2 pl-4 pr-2 py-2.5 ${JOIN_BADGE_TAP_CLASS} hover:bg-black/40 rounded-l-full transition-colors`}
        >
          <PiBroadcastFill className="text-green-300 flex-shrink-0" />
          <span>{joinBadgeLabel(state)}</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          title={dismissLabel}
          data-testid="groove-join-badge-dismiss"
          className="flex items-center justify-center min-h-[44px] min-w-[44px] hover:bg-black/40 rounded-r-full transition-colors"
        >
          <PiXBold />
        </button>
      </div>
    </div>
  );
}
