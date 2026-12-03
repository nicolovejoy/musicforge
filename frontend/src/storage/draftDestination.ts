import type { ConnectionStatus } from './driveConnectionLogic';

/** Complete evidence captured by the creation operation after its server probe. */
export interface DraftDestinationInput {
  signedIn: boolean;
  status: ConnectionStatus;
  remembered: boolean | null;
  hasConnectedBefore: boolean;
  driveAvailable: boolean;
}

export type DraftDestination =
  | { kind: 'create'; destination: 'drive' | 'firestore' }
  | { kind: 'cannot-create'; reason: 'signed-out' | 'drive-unavailable' };

/** Called once at creation, never during rendering. A write cannot change homes. */
export function resolveDraftDestination(input: DraftDestinationInput): DraftDestination {
  if (!input.signedIn) return { kind: 'cannot-create', reason: 'signed-out' };
  if (input.status === 'unconfigured') return { kind: 'create', destination: 'firestore' };
  if (input.remembered === false) return { kind: 'create', destination: 'firestore' };
  if (input.remembered === true) {
    return input.driveAvailable
      ? { kind: 'create', destination: 'drive' }
      : { kind: 'cannot-create', reason: 'drive-unavailable' };
  }
  return input.hasConnectedBefore
    ? { kind: 'cannot-create', reason: 'drive-unavailable' }
    : { kind: 'create', destination: 'firestore' };
}

export class DraftCreationBlocked extends Error {
  readonly reason: 'signed-out' | 'drive-unavailable';
  constructor(reason: 'signed-out' | 'drive-unavailable') {
    super(reason === 'signed-out'
      ? 'Sign in to create a draft.'
      : "Can't reach Google Drive right now. Try New Draft again, or reconnect Google Drive.");
    this.reason = reason;
  }
}
