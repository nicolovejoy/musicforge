// The one reader of an uploaded PDF's bytes (Decision 9): Drive first, and the
// copy kept on the device (the score mirror) when Drive cannot be reached.
// Every open site in useSongViewer reads through here. No React.
import type { ChartStore } from '@/storage/chartStore';
import type { ScoreMirror } from '@/storage/scoreMirror';
import { DriveError } from '@/storage/driveTypes';
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';
import { sha256HexOfBlob } from '@/utils/bundleHash';
import { CONNECT_STORAGE_TEXT, uploadedPdfOpenFailureText, type PdfReadFailure } from '@/utils/offlinePdfLogic';

export interface UploadedPdfReadDeps {
  store: Pick<ChartStore, 'getPdfBlob'> | null;
  mirror: Pick<ScoreMirror, 'getPdf' | 'putPdf' | 'deletePdf'> | null;
  /** Fire-and-forget: record the hash on a file that has none (Decision 7). */
  recordSha256?: (fileId: string, sha256: string) => void;
  hash?: (blob: Blob) => Promise<string>;
  now?: () => number;
  /** The storage connection's status; absent reads as 'error'. */
  storageStatus?: ConnectionStatus;
  /** Asked once, only when the read has failed; absent reads navigator.onLine (true with no navigator). */
  isOnline?: () => boolean;
}

/** An uploaded PDF that could not be read, and no copy is kept on this device.
 *  Its message is uploadedPdfOpenFailureText's; `cause` is Drive's error when there was one. */
export class UploadedPdfNotKeptError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'UploadedPdfNotKeptError';
  }
}

const navigatorOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine);

// No open site passes a signal today. driveClient reports an aborted signal as
// DriveError('network', 'The request was cancelled.'), not an AbortError, so
// that case falls to the kept copy like any network failure.
const isAbort = (error: unknown) => (error as { name?: unknown } | null)?.name === 'AbortError';

/** The kept copy, or undefined when none is held or the mirror cannot be read. */
async function keptCopy(fileId: string, mirror: UploadedPdfReadDeps['mirror']) {
  if (!mirror) return undefined;
  try {
    return await mirror.getPdf(fileId);
  } catch (error) {
    console.warn(`Could not read the kept copy of uploaded PDF ${fileId}:`, error);
    return undefined;
  }
}

/** The kept copy as a read's answer: last saved when it is of another version than the row names. */
async function fromKeptCopy(ref: { fileId: string; version?: string }, mirror: UploadedPdfReadDeps['mirror']) {
  const stored = await keptCopy(ref.fileId, mirror);
  if (!stored) return undefined;
  return { blob: stored.blob, lastSaved: !!ref.version && stored.version !== ref.version };
}

/** No copy to fall back on: the words for this failure, or Drive's own error. With no
 *  mirror (render on device off) nothing new is said: the connect sentence, or Drive's
 *  own error. Never rejects with nothing: no text and no Drive error is the connect sentence. */
function notKept(failure: PdfReadFailure, deps: UploadedPdfReadDeps, driveError?: unknown): never {
  if (!deps.mirror) {
    if (failure.cause === 'drive' && driveError !== undefined) throw driveError;
    throw new UploadedPdfNotKeptError(CONNECT_STORAGE_TEXT, driveError);
  }
  const online = (deps.isOnline ?? navigatorOnline)();
  const text = uploadedPdfOpenFailureText(failure, { status: deps.storageStatus ?? 'error', online });
  if (text === null) {
    if (driveError !== undefined) throw driveError;
    throw new UploadedPdfNotKeptError(CONNECT_STORAGE_TEXT);
  }
  throw new UploadedPdfNotKeptError(text, driveError);
}

/** Keep the bytes Drive answered with; record the hash of a file that has none. Never rejects. */
async function keep(ref: { fileId: string; version?: string }, blob: Blob, deps: UploadedPdfReadDeps): Promise<void> {
  const { fileId } = ref;
  try {
    const { mirror } = deps;
    if (!mirror && ref.version) return;
    const stored = mirror ? await mirror.getPdf(fileId) : undefined;
    let version = ref.version;
    if (!version) {
      version = await (deps.hash ?? sha256HexOfBlob)(blob);
      deps.recordSha256?.(fileId, version);
    }
    if (!mirror || stored?.version === version) return;
    await mirror.putPdf({ fileId, version, blob, lastUsedAt: (deps.now ?? Date.now)() });
  } catch (error) {
    console.warn(`Could not keep a copy of uploaded PDF ${fileId}:`, error);
  }
}

/** An uploaded PDF's bytes: Drive first, the kept copy when Drive cannot be reached (Decision 9).
 *  `version` is the row's chart_sha256. `lastSaved` is true when the kept copy served is of
 *  another version (ruling 6). With no copy, rejects with UploadedPdfNotKeptError carrying
 *  uploadedPdfOpenFailureText's words, or with Drive's own error when it has none. */
export async function readUploadedPdfBlob(
  ref: { fileId: string; version?: string },
  deps: UploadedPdfReadDeps,
): Promise<{ blob: Blob; lastSaved: boolean }> {
  const { store, mirror } = deps;
  if (!store) {
    const kept = await fromKeptCopy(ref, mirror);
    if (kept) return kept;
    return notKept({ cause: 'noStore' }, deps);
  }
  let blob: Blob;
  try {
    blob = await store.getPdfBlob(ref.fileId);
  } catch (error) {
    if (isAbort(error)) throw error;
    if (error instanceof DriveError && error.kind === 'not_found') {
      if (mirror) {
        await mirror.deletePdf(ref.fileId).catch((e: unknown) =>
          console.warn(`Could not drop the kept copy of uploaded PDF ${ref.fileId}:`, e));
      }
      throw error;
    }
    const kept = await fromKeptCopy(ref, mirror);
    if (kept) return kept;
    // A store that throws a plain Error (not a DriveError) gets Drive's own error back, as 'unknown' does.
    return notKept({ cause: 'drive', kind: error instanceof DriveError ? error.kind : 'unknown' }, deps, error);
  }
  void keep(ref, blob, deps);
  return { blob, lastSaved: false };
}
