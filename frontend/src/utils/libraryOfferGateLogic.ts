// Which face the library offer has in Settings → Library updates, the one
// place Eric's release is offered (nothing about a release shows on load;
// ruled 2026-11-21). With Drive connected it offers the import. With no Drive
// it has no face: a person on the device library already holds his charts, and
// Drive connect lives in the Storage block alone. While a remembered grant is
// still being restored (page load, or the return from Google's consent) it
// waits.
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';
import { reconnectNeeded } from '@/storage/driveReconnectLogic';

export type OfferGate = 'none' | 'wait' | 'import';

export interface OfferDriveState {
  /** Someone is signed in. Any account counts, with or without an email. */
  signedIn: boolean;
  /** A usable Drive store is present. */
  connected: boolean;
  status: ConnectionStatus;
  /** The server's word on a grant; null = not yet known. */
  remembered: boolean | null;
  hasConnectedBefore: boolean;
}

export function libraryOfferGate(d: OfferDriveState): OfferGate {
  // The offer is made to an account: signed out, it has no face.
  if (!d.signedIn) return 'none';
  if (d.connected) return 'import';
  if (d.status === 'unconfigured') return 'none';
  // A grant whose refresh failed: the reconnect stripe is the one message about it.
  if (reconnectNeeded(d.status, d.remembered, d.hasConnectedBefore)) return 'none';
  // The grant restore has not settled: say nothing until it does.
  if (d.remembered === null && (d.status === 'disconnected' || d.status === 'connecting')) return 'wait';
  if (d.remembered === true && d.status === 'connecting') return 'wait';
  // Signed in with no grant: nothing to offer until Drive is connected.
  return 'none';
}

/**
 * Whether Settings → Library updates renders at all: on the render switch,
 * signed in, with Google Drive connected. Read by
 * LibraryUpdatesSection and by the Settings page's Library and storage summary,
 * so the row never names a block the sheet leaves out.
 */
export function libraryUpdatesShown(s: { switchOn: boolean; signedIn: boolean; gate: OfferGate }): boolean {
  return s.switchOn && s.signedIn && s.gate === 'import';
}
