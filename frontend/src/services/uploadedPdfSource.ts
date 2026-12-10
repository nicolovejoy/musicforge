// The one reader of an uploaded PDF's bytes (Decision 9): Drive first, and the
// copy kept on the device (the score mirror) when Drive cannot be reached.
// Every open site in useSongViewer reads through here. No React.
import type { ChartStore } from '@/storage/chartStore';
import { saveFailureOf, type ScoreMirror } from '@/storage/scoreMirror';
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

/** An uploaded PDF as a read names it: the row's version, and its title (the file's) when the caller has one. */
export interface UploadedPdfRef { fileId: string; version?: string; title?: string }

/** Keep the bytes Drive answered with, under the held title or else the row's; record the hash
 *  of a file that has none. A held copy of the same version is not rewritten, except to give a
 *  title to one that has none. Never rejects. */
async function keep(ref: UploadedPdfRef, blob: Blob, deps: UploadedPdfReadDeps): Promise<void> {
  const { fileId } = ref;
  try {
    const { mirror } = deps;
    if (!mirror && ref.version) return;
    let version = ref.version;
    if (!version) {
      version = await (deps.hash ?? sha256HexOfBlob)(blob);
      deps.recordSha256?.(fileId, version);
    }
    if (!mirror) return;
    // Read the held record last, right before the write: the hash above can take a while, and a
    // Save offline may have marked the copy meanwhile. A new record over a held one keeps its mark.
    const stored = await mirror.getPdf(fileId);
    if (stored?.version === version) {
      // A copy kept before titles were written gets one now (putPdf keeps its mark).
      if (stored.title === undefined && ref.title !== undefined) await mirror.putPdf({ ...stored, title: ref.title });
      return;
    }
    const title = stored?.title ?? ref.title;
    await mirror.putPdf({
      fileId, version, blob, lastUsedAt: (deps.now ?? Date.now)(), bytes: blob.size,
      ...(stored?.pinnedAt !== undefined ? { pinnedAt: stored.pinnedAt } : {}),
      ...(title !== undefined ? { title } : {}),
    });
  } catch (error) {
    console.warn(`Could not keep a copy of uploaded PDF ${fileId}:`, error);
  }
}

/** An uploaded PDF's bytes: Drive first, the kept copy when Drive cannot be reached (Decision 9).
 *  `version` is the row's chart_sha256. `lastSaved` is true when the kept copy served is of
 *  another version (ruling 6). With no copy, rejects with UploadedPdfNotKeptError carrying
 *  uploadedPdfOpenFailureText's words, or with Drive's own error when it has none.
 *  `title`, when given, is written on the copy kept (keptPdfTitleOf). */
export async function readUploadedPdfBlob(
  ref: UploadedPdfRef,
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

export interface SaveUploadedPdfDeps {
  store: Pick<ChartStore, 'getPdfBlob'> | null;
  mirror: Pick<ScoreMirror, 'getPdf' | 'savePdf' | 'pinPdf'> | null;
  hash?: (blob: Blob) => Promise<string>;
  now?: () => number;
}

/** Keep one uploaded PDF on the device and mark it saved offline (Save offline). A held copy
 *  that serves the row is only pinned, with no download; otherwise Drive is read and the
 *  bytes written. With no mirror (render on device off) nothing is done. Never rejects:
 *  'quota' when the device is full, 'failed' for anything else. */
export async function saveUploadedPdf(
  ref: { fileId: string; version?: string },
  title: string,
  deps: SaveUploadedPdfDeps,
): Promise<'saved' | 'quota' | 'failed'> {
  const { store, mirror } = deps;
  const { fileId } = ref;
  if (!mirror) return 'failed';
  const now = (deps.now ?? Date.now)();
  try {
    const held = await mirror.getPdf(fileId);
    const serves = held !== undefined
      && (ref.version !== undefined ? held.version === ref.version : held.pinnedAt !== undefined);
    if (serves) {
      try {
        if (await mirror.pinPdf(fileId, title, now)) return 'saved';
      } catch (error) {
        console.warn(`Could not mark uploaded PDF ${fileId} as saved:`, error);
        return saveFailureOf(error);
      }
      // The copy vanished between the read and the pin: read Drive as if none were held.
    }
    if (!store) return 'failed';
    const blob = await store.getPdfBlob(fileId);
    const version = ref.version ?? (await (deps.hash ?? sha256HexOfBlob)(blob));
    // A replaced saved copy takes a fresh pinnedAt (a putPdf, as keep() makes, keeps the old one).
    // The Settings list sorts on the mark's age (keptPdfLines), so a copy saved again moves up.
    return await mirror.savePdf({ fileId, version, blob, lastUsedAt: now, pinnedAt: now, title, bytes: blob.size });
  } catch (error) {
    console.warn(`Could not save uploaded PDF ${fileId} offline:`, error);
    return 'failed';
  }
}
