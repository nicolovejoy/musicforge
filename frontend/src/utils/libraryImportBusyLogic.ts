// A library import is the one long task on the Settings → Library and storage
// sheet: it downloads Eric's zip, then writes charts to the user's Drive for
// minutes. Closing the sheet mid-run would drop its progress and its outcome
// lines, and a second Import could then start over the first. This file holds
// the three small rules that prevent both: which steps count as busy, a close
// that does nothing while busy, and a lock so only one import runs at a time
// (across the sheet and the setlist file picker, which each run their own).

/** The offer flow's steps that must not be interrupted. */
export function isImportBusy(stepKind: string): boolean {
  return stepKind === 'downloading' || stepKind === 'importing';
}

/** A close handler that ignores Escape, Close and the backdrop while a run is in flight. */
export function closeUnlessBusy(busy: boolean, onClose: () => void): () => void {
  return () => {
    if (!busy) onClose();
  };
}

let importRunning = false;

/** Take the import lock; false when another import already holds it. */
export function tryAcquireImportLock(): boolean {
  if (importRunning) return false;
  importRunning = true;
  return true;
}

export function releaseImportLock(): void {
  importRunning = false;
}
