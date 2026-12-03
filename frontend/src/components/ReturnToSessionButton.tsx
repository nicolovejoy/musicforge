import { PiBroadcastFill } from 'react-icons/pi';
import { Tooltip } from './Tooltip';
import { NAV_MIN_TAP_HEIGHT_CLASS } from './topNavLayoutLogic';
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
  /** `nav`: TopNav's pill (icon, "Return" from md up, the full name as its
   *  title). `toolbar`: a 56px circle in a chart viewer's row, before Share
   *  with band (the one Groove Sync slot). `menu`: the viewer ⋯ row it folds
   *  into, styled by the caller's `className`. */
  variant: 'nav' | 'toolbar' | 'menu';
  /** The ⋯ menu's row classes (`menu` only; each viewer has its own). */
  className?: string;
}

/** Return to a minimized Groove Sync session (#825). One control in TopNav
 *  and in both viewers' toolbars; the caller decides when it shows
 *  (`showReturnToSession`). */
export function ReturnToSessionButton({ leaderName, onReturn, variant, className }: ReturnToSessionButtonProps) {
  const label = returnButtonLabel(leaderName);

  if (variant === 'nav') {
    return (
      <button
        onClick={onReturn}
        className={`flex items-center gap-1.5 shrink-0 px-2 md:px-3 py-1.5 ${NAV_MIN_TAP_HEIGHT_CLASS} bg-live-tint border border-live-line hover:border-live rounded-full text-live transition-colors ml-1 mr-1 md:mr-2`}
        title={label}
      >
        <PiBroadcastFill className="text-sm" />
        <span className="text-xs font-medium hidden md:inline">{RETURN_TO_SESSION_COPY.navText}</span>
      </button>
    );
  }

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
