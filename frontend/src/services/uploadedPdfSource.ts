// The one reader of an uploaded PDF's bytes (Decision 9): Drive first, and the
// copy kept on the device (the score mirror) when Drive cannot be reached.
// Every open site in useSongViewer reads through here. No React.
import type { ChartStore } from '@/storage/chartStore';
import type { ScoreMirror } from '@/storage/scoreMirror';
import { DriveError } from '@/storage/driveTypes';
import { sha256HexOfBlob } from '@/utils/bundleHash';

export interface UploadedPdfReadDeps {
  store: Pick<ChartStore, 'getPdfBlob'> | null;
  mirror: Pick<ScoreMirror, 'getPdf' | 'putPdf' | 'deletePdf'> | null;
  /** Fire-and-forget: record the hash on a file that has none (Decision 7). */
  recordSha256?: (fileId: string, sha256: string) => void;
  hash?: (blob: Blob) => Promise<string>;
  now?: () => number;
}

const NO_STORAGE = 'Connect your storage to open this chart.';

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

/** A copy serves the row when the row names no version, or the same one. */
async function usableCopy(ref: { fileId: string; version?: string }, mirror: UploadedPdfReadDeps['mirror']) {
  const stored = await keptCopy(ref.fileId, mirror);
  return stored && (!ref.version || stored.version === ref.version) ? stored : undefined;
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
 *  `version` is the row's chart_sha256. Rejects with Drive's error, or with
 *  Error('Connect your storage to open this chart.') when there is no store and no usable copy. */
export async function readUploadedPdfBlob(ref: { fileId: string; version?: string }, deps: UploadedPdfReadDeps): Promise<Blob> {
  const { store, mirror } = deps;
  if (!store) {
    const stored = await usableCopy(ref, mirror);
    if (stored) return stored.blob;
    throw new Error(NO_STORAGE);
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
    const stored = await usableCopy(ref, mirror);
    if (stored) return stored.blob;
    throw error;
  }
  void keep(ref, blob, deps);
  return blob;
}
