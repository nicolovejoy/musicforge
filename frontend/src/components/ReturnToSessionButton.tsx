import { PiBroadcastFill } from 'react-icons/pi';
import { Tooltip } from './Tooltip';
import { TOOLBAR_BUTTON, TOOLBAR_ICON } from '@/utils/viewerToolbarLogic';
import { RETURN_TO_SESSION_COPY, returnButtonLabel } from '@/utils/grooveSyncReturnLogic';

/** The live-tinted toolbar circle: a `TOOLBAR_BUTTON` with the nav pill's
 *  tint, line and hover (#825). The neutral hover fill would wash out the
 *  tint, so the border darkens instead, as on the nav pill. */
export const TOOLBAR_RETURN_BUTTON =
  `${TOOLBAR_BUTTON.replace('hover:bg-surface-active', 'hover:border-live')} bg-live-tint border border-live-line text-live`;

interface ReturnToSessionButtonProps {
  leaderName?: string;
  onReturn?: () => void;
  /** `toolbar`: a 56px circle in a chart viewer's row, before Share
   *  with band (the one Groove Sync slot). `menu`: the viewer ⋯ row it folds
   *  into, styled by the caller's `className`. */
  variant: 'toolbar' | 'menu';
  /** The ⋯ menu's row classes (`menu` only; each viewer has its own). */
  className?: string;
}

/** Return to a minimized Groove Sync session (#825), in both viewers'
 *  toolbars; the caller decides when it shows (`showReturnToSession`). On a
 *  page it is a row of TopNav's session control (#179). */
export function ReturnToSessionButton({ leaderName, onReturn, variant, className }: ReturnToSessionButtonProps) {
  const label = returnButtonLabel(leaderName);

  if (variant === 'menu') {
    // No aria-label: the row's own words are its name, so a voice command
    // that reads them ("Return to session") finds it.
    return (
      <button onClick={onReturn} className={`${className ?? ''} text-live`}>
        <PiBroadcastFill />
        <span className="text-sm">{RETURN_TO_SESSION_COPY.menuText}</span>
      </button>
    );
  }

  return (
    <Tooltip label={label}>
      <button onClick={onReturn} className={TOOLBAR_RETURN_BUTTON} aria-label={label}>
        <PiBroadcastFill className={TOOLBAR_ICON} />
      </button>
    </Tooltip>
  );
}
