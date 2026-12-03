// Reader-facing strings for importing a bundle: the progress line and the
// refusal of an older release. Kept out of SetlistManager.tsx and bundleImport.ts.

export const importProgress = (done: number, total: number): string => `Importing ${done} of ${total}…`;

/** Shown under the progress line while a bundle import runs (it can take minutes in the tab). */
export const importKeepOpen = 'Keep this tab open and your device awake until the import finishes.';

/** A second import was started while one is still running (Settings and the setlist file picker both import). */
export const importAlreadyRunning = 'An import is already running. Wait for it to finish.';

/** The import was asked for one release (the library offer) and the zip is another, or no release at all. */
export const notTheReleaseMessage = (tag: string): string => `That file is not the ${tag} release.`;

export const olderReleaseMessage = (bundleOrdinal: number, heldOrdinal: number): string =>
  `That bundle is an older release (${bundleOrdinal}) than the one you already have (${heldOrdinal}). Nothing was imported.`;

/** A zip import writes charts into the user's Drive, so it needs Drive connected. */
export const CONNECT_DRIVE_TO_IMPORT = 'Connect Google Drive in Settings to import charts.';
