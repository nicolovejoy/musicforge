import { DriveError } from './driveTypes';

/** A sentence a person can act on; the raw error goes to the console (#718). */
export function driveFailureReason(err: unknown): string {
  if (err instanceof DriveError) {
    if (err.kind === 'network') return 'check your connection.';
    if (err.kind === 'unauthorized') return 'reconnect Google Drive in Settings.';
    if (err.kind === 'not_found') return 'the file is no longer in your Drive.';
  }
  return 'try again.';
}
