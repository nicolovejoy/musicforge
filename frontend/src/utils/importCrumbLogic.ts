// Import crumbs (#911): the console line and the event fields for every bundle
// import, success or failure. Pure; useBundleImport emits.

import { BundleFormatError } from '@/utils/bundle';
import { CONNECT_DRIVE_TO_IMPORT } from '@/utils/bundleCopy';

export type ImportErrorKind = 'format' | 'no-drive' | 'error';

/** `format` for a bad bundle, `no-drive` for Drive not connected, `error` for anything else. */
export function importErrorKind(err: unknown): ImportErrorKind {
  if (err instanceof BundleFormatError) return 'format';
  if (err instanceof Error && err.message === CONNECT_DRIVE_TO_IMPORT) return 'no-drive';
  return 'error';
}

export interface ImportDoneEvent {
  /** The manifest's release tag; empty or absent for a non-release bundle. */
  release?: string;
  added: number;
  revised: number;
  skipped: number;
  ms: number;
}

export interface ImportFailedEvent {
  /** The tag the import was asked for, when it was asked for one. */
  release?: string;
  errorKind: ImportErrorKind;
  ms: number;
}

const seconds = (ms: number) => Math.round(ms / 1000);

/** `[import] bundle-2: 845 added, 0 revised, 3 skipped in 312 s` */
export function importDoneLine(e: ImportDoneEvent): string {
  return `[import] ${e.release || 'bundle'}: ${e.added} added, ${e.revised} revised, ${e.skipped} skipped in ${seconds(e.ms)} s`;
}

/** `[import] failed after 40 s: <error message>` */
export function importFailedLine(ms: number, err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return `[import] failed after ${seconds(ms)} s: ${message}`;
}

/** `[import] filled this device from bundle-2 (Include set + 812 scores) in 3 s` */
export function fillDoneLine(tag: string, scores: number, ms: number): string {
  return `[import] filled this device from ${tag} (Include set + ${scores} scores) in ${seconds(ms)} s`;
}

/**
 * `[import] stamp: full pass, 4 stamped` for the first pass over a mirror,
 * `[import] stamp: read 3 scores, 2 stamped` for a later one, which reads
 * only the scores a sync fetched or an import wrote (#916). The caller prints
 * no line for a pass that stamped nothing (#959).
 */
export function stampDoneLine(read: 'full' | number, stamped: number): string {
  const pass = read === 'full' ? 'full pass' : `read ${read} ${read === 1 ? 'score' : 'scores'}`;
  return `[import] stamp: ${pass}, ${stamped} stamped`;
}

/** `[import] stamp: skipped, <reason>` */
export function stampSkippedLine(err: unknown): string {
  const reason = err instanceof Error ? err.message : String(err);
  return `[import] stamp: skipped, ${reason}`;
}

/** `[import] fill skipped: <reason>` */
export function fillSkippedLine(err: unknown): string {
  const reason = err instanceof Error ? err.message : String(err);
  return `[import] fill skipped: ${reason}`;
}
