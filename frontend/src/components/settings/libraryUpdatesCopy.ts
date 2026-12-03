// Reader-facing strings for library updates (render on device, Task 3.2): the
// Settings block and its import flow. Import
// fetches Eric's zip in one tap (a presigned S3 URL); when that fails, the
// Download link and the picker take the saved file instead.

import { notTheReleaseMessage } from '@/utils/bundleCopy';
import { missingChartsSentence } from '@/utils/bundleImport';

export const LIBRARY_UPDATES_COPY = {
  heading: 'Library updates',
  checkNow: 'Check now',
  checking: 'Checking…',
  upToDate: 'Your library is up to date.',
  checkFailed: "Couldn't check for a new release. Try again later.",
  download: 'Download',
  chooseFile: 'Download, then choose the file to import.',
  importFailed: "Couldn't import that file. Try again.",
  /** The one-tap download worked but the import failed: the user never chose a file. */
  importFailedOneTap: "Couldn't import Eric's library. Try again.",
  chooseFileLabel: 'Downloaded library file',
  waitingForCatalog: 'Waiting for the catalog before the import can start.',
  importing: 'Importing…',
  importOneTap: 'Import',
  downloading: "Downloading Eric's library…",
  downloadFailed: "Couldn't download it here. Download it, then choose the file.",
  /** Under the Drive progress once the device phase is done: the charts open from this device already. */
  readyBeforeDrive: 'Your charts are ready to open now. Keep this tab open until saving finishes.',
} as const;

/** The import's device phase: the scores written to this device ahead of Drive. */
export const copyingToDevice = (n: number, m: number): string => `Copying to this device: ${n} of ${m}`;

/** The import's Drive phase: the plan's steps done. */
export const savingToDrive = (n: number, m: number): string => `Saving to your Google Drive: ${n} of ${m}`;

export const releaseOffer = (tag: string): string => `Eric released ${tag}. Update your library?`;

const charts = (n: number): string => `${n} ${n === 1 ? 'chart' : 'charts'}`;

export const ericUpdated = (n: number): string => `Eric updated ${charts(n)}.`;

/** An import that only wrote new charts (a first import): the count it added. */
export const ericAdded = (n: number): string => `Eric added ${charts(n)} to your library.`;

/**
 * The confirmation after an import: the added count when it only added, else
 * the revised count; null when it wrote nothing (the release was already
 * held), where "Your library is up to date." says it all.
 */
export function importConfirmation(result: { added: number; revised: number }): string | null {
  if (result.revised === 0 && result.added === 0) return null;
  return result.revised === 0 ? ericAdded(result.added) : ericUpdated(result.revised);
}

const list = (names: readonly string[]): string => names.join(', ');

export const setlistsCreated = (names: readonly string[]): string =>
  names.length === 1 ? `New setlist: ${names[0]}.` : `New setlists: ${list(names)}.`;

export const setlistsKept = (names: readonly string[]): string =>
  names.length === 1
    ? `Your setlist ${names[0]} was kept as it is.`
    : `Your setlists ${list(names)} were kept as they are.`;

/** The picked file is not the release the offer named (another release, or a user export): refused before any write. */
export const notTheRelease = notTheReleaseMessage;

/** The charts a created setlist wants that the bundle lacked: the bundle import's own sentence. */
export const missingCharts = missingChartsSentence;

/**
 * What the offer says once an import of the offered release ends, line by
 * line: the chart count (none when nothing was written), the setlists
 * created, the owned setlists kept, the charts a created setlist lacks, then
 * that the library is up to date.
 */
export function importOutcomeLines(run: {
  result: { added: number; revised: number; setlistsKept: readonly string[]; missing: readonly string[] };
  setlistNames: readonly string[];
}): string[] {
  const { result, setlistNames } = run;
  const confirmation = importConfirmation(result);
  return [
    ...(confirmation ? [confirmation] : []),
    ...(setlistNames.length > 0 ? [setlistsCreated(setlistNames)] : []),
    ...(result.setlistsKept.length > 0 ? [setlistsKept(result.setlistsKept)] : []),
    ...(result.missing.length > 0 ? [missingCharts(result.missing)] : []),
    LIBRARY_UPDATES_COPY.upToDate,
  ];
}
