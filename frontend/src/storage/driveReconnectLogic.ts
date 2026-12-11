// #481: the pure decisions behind "Google Drive needs to be reconnected".
// A server grant whose token refresh failed stays remembered while access
// is unavailable. These decisions do not depend on OAuth transport or React.
import type { ConnectionStatus } from './driveConnectionLogic';
import type { SongwriterDraft } from '@/types/songwriter';

/** Reconnect UI requires evidence of a grant, not simply an unknown probe. */
export function reconnectNeeded(status: ConnectionStatus, remembered: boolean | null, hasConnectedBefore = false): boolean {
  return status === 'error' && (remembered === true || (remembered === null && hasConnectedBefore));
}

/**
 * #1096: the probe failed (offline, say) and nothing says this account ever
 * had a grant: the server never answered and this device has no
 * has-ever-connected hint. Such an account is not waiting for a Drive list.
 * The complement of `reconnectNeeded` within the 'error' status.
 */
export function noDriveGrantKnown(status: ConnectionStatus, remembered: boolean | null, hasConnectedBefore = false): boolean {
  return status === 'error' && remembered !== true && !hasConnectedBefore;
}

/**
 * #1096: the line under a setlist's title while its Export is held for the
 * Drive list (#697). None for an account with no Drive grant, whose list is
 * never coming; the offline banner already says the network is down.
 */
export function driveWaitLine(input: {
  isOwner: boolean;
  driveListed: boolean;
  reconnectNeeded: boolean;
  noDriveGrant: boolean;
}): 'reconnect' | 'waiting' | null {
  if (!input.isOwner || input.driveListed || input.noDriveGrant) return null;
  return input.reconnectNeeded ? 'reconnect' : 'waiting';
}

export const RECONNECT_STRIPE_TEXT = 'Google Drive needs to be reconnected.';

/**
 * #491: the "Couldn't load your Drive charts" banner (#476) is for a list
 * call that failed against a live connection. Once reconnect is needed the
 * stripe above is the single message about Drive being unreachable — a
 * stale list error from just before the connection dropped must not also
 * render alongside (or instead of, before the stripe's own async settling)
 * the reconnect stripe.
 */
export function visibleDriveListError(error: string | null, reconnectIsNeeded: boolean): string | null {
  return reconnectIsNeeded ? null : error;
}

/** The stripe belongs where the catalog is (Home since #1019) and on SongForge (#481's ruling),
 *  nowhere else. Never while the device is offline (ruled 2026-12-11): the probe fails for want
 *  of a network, Drive is still connected, and Connect could do nothing. */
export function showReconnectStripe(pathname: string, online = true): boolean {
  if (!online) return false;
  return pathname === '/' || pathname === '/songforge' || pathname === '/songwriter';
}

/**
 * "Move to Drive" is offered on a Firestore draft that has no catalog
 * companion (a saved one links to a catalog song by title; moving it would
 * orphan that link) while Drive is connected.
 */
export function canMoveToDrive(
  draft: Pick<SongwriterDraft, 'source' | 'catalogStatus'>,
  status: ConnectionStatus,
): boolean {
  return draft.source === 'firestore' && draft.catalogStatus !== 'saved' && status === 'connected';
}
