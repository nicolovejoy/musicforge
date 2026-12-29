import { PiBroadcastFill, PiSignOutBold, PiXBold } from 'react-icons/pi';
import type { IconType } from 'react-icons';
import type { SessionControlRow } from '@/utils/grooveSyncSessionControlLogic';

/** The session control's row icons and tones, the same in TopNav's menu and a viewer's ⋯ (#179). */
export const SESSION_ROW_ICON: Record<SessionControlRow['kind'], IconType> = {
  stop: PiXBold,
  return: PiBroadcastFill,
  leave: PiSignOutBold,
  follow: PiBroadcastFill,
};

export const sessionRowTone = (kind: SessionControlRow['kind']): string =>
  kind === 'stop' || kind === 'leave' ? 'text-danger' : 'text-live';
