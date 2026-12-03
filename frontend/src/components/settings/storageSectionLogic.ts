/**
 * When StorageSection shows, and which of its controls. One function, read by
 * the section itself and by the Settings page's "Library and storage" summary
 * (via useLibrarySheetContents), so the row never names a Drive block the sheet
 * does not render.
 */
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';

export interface StorageSectionInput {
  /** Someone is signed in. Any account counts, with or without an email. */
  signedIn: boolean;
  status: ConnectionStatus;
  /** The server's word on a grant; null = not yet known. */
  remembered: boolean | null;
  hasConnectedBefore: boolean;
}

export interface StorageSectionFlags {
  connected: boolean;
  showDisconnect: boolean;
  showReconnect: boolean;
  /** False when the section renders nothing. */
  shown: boolean;
}

export function storageSectionFlags({ signedIn, status, remembered, hasConnectedBefore }: StorageSectionInput): StorageSectionFlags {
  // Drive belongs to an account: signed out, the section renders nothing.
  if (!signedIn) return { connected: false, showDisconnect: false, showReconnect: false, shown: false };
  const connected = status === 'connected';
  const showDisconnect = connected || remembered === true || (remembered === null && hasConnectedBefore);
  const showReconnect = !connected && status !== 'unconfigured';
  return { connected, showDisconnect, showReconnect, shown: true };
}
