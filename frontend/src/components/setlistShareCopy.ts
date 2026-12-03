// What the setlist page says while Export, Share and Transfer are working
// (#1014). Reader-facing text lives here, not in SetlistViewer.

/** Shown from the press until the first Drive chart has been read. */
export const EXPORT_PREPARING = 'Preparing the export…';
export const EXPORT_CANCEL = 'Cancel';
/** The Cancel button's accessible name: a bare "Cancel" does not say what it cancels (#1035). */
export const EXPORT_CANCEL_LABEL = 'Cancel export';
export const EXPORT_CANCELLED = 'Export cancelled.';
/** How long "Export cancelled." stays once the run has stopped. */
export const EXPORT_CANCELLED_LINGER_MS = 2000;
/** How long "Exported NAME" stays. */
export const EXPORT_DONE_TOAST_MS = 2500;

export const SHARE_BUSY = 'Sharing…';
export const TRANSFER_BUSY = 'Transferring…';

/**
 * The export's status line. `done` counts the Drive charts read so far: the
 * build reports a chart once its bytes are in, so the line names the chart
 * just read, and the first read (with the Drive list before it) shows as
 * "Preparing the export…".
 */
export function exportProgressLine(done: number, total: number): string {
  if (done <= 0 || total <= 0) return EXPORT_PREPARING;
  return `Reading chart ${Math.min(done, total)} of ${total}…`;
}

/** The toast when the file has been handed to the browser. */
export function exportedMessage(fileName: string): string {
  return `Exported ${fileName}`;
}
