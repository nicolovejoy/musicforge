// What the library offer says while an import runs (library onboarding,
// Task 4). The import ticks a `device` phase (the scores written to the
// on-device mirror ahead of Drive) then a `drive` phase (the plan's steps).
// Once the device phase reached its total, every chart engraves from this
// device while Drive fills (renderChart.importReadiness.test.ts), so the Drive
// progress carries readyBeforeDrive instead of importKeepOpen. A device phase
// that ended short, or none at all, keeps importKeepOpen.

import { importKeepOpen } from './bundleCopy';
import type { ImportPhase } from './bundleImport';
import {
  LIBRARY_UPDATES_COPY as COPY,
  copyingToDevice,
  savingToDrive,
} from '@/components/settings/libraryUpdatesCopy';

export interface ImportProgressState {
  phase: ImportPhase;
  done: number;
  total: number;
  /** The device phase reached its total: the library opens from this device now. */
  readyOnDevice: boolean;
}

/** Before the first tick. */
export const IMPORT_PROGRESS_START: ImportProgressState = { phase: 'device', done: 0, total: 0, readyOnDevice: false };

export function importProgressAfter(prev: ImportProgressState, done: number, total: number, phase: ImportPhase): ImportProgressState {
  const readyOnDevice = prev.readyOnDevice || (phase === 'device' && total > 0 && done === total);
  return { phase, done, total, readyOnDevice };
}

/** The progress line and the note under it. */
export function importingLines(p: ImportProgressState): { progress: string; note: string } {
  const progress = p.total === 0
    ? COPY.importing
    : p.phase === 'device' ? copyingToDevice(p.done, p.total) : savingToDrive(p.done, p.total);
  const note = p.phase === 'drive' && p.readyOnDevice ? COPY.readyBeforeDrive : importKeepOpen;
  return { progress, note };
}
