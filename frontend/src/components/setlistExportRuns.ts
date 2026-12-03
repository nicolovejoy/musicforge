// #1014: the export running on each setlist, held outside the viewer, one per
// account and setlist (#1035): after a sign-out and a sign-in on another
// account, the second account does not see the first one's run, and cannot
// cancel it. Every function here takes the key `exportRunKey` makes. The
// viewer unmounts when the person leaves the setlist page and a build already
// started goes on (and still downloads), so "one export at a time" cannot live
// in one mount's state: a viewer mounted again on the same setlist reads the
// run here, shows its status line and keeps Export disabled until it settles.
// No React; SetlistViewer reads it through useSyncExternalStore.

/** The export's status line: a run counting its Drive charts, or the word that it was cancelled. */
export type ExportStatus = { phase: 'running'; done: number; total: number } | { phase: 'cancelled' };

export interface ExportRunView {
  /** The build has not settled: Export is disabled. */
  exporting: boolean;
  status: ExportStatus;
}

interface Run {
  controller: AbortController;
  view: ExportRunView;
}

const runs = new Map<string, Run>();

/** The key a run is held under: the account and the setlist. No account (signed out) is its own key. */
export function exportRunKey(uid: string | null | undefined, setlistId: string): string {
  return JSON.stringify([uid ?? null, setlistId]);
}
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

function setView(run: Run, view: ExportRunView) {
  run.view = view;
  emit();
}

export function subscribeExportRuns(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The run under this key, or null. The same object until something changes. */
export function exportRunView(runKey: string): ExportRunView | null {
  return runs.get(runKey)?.view ?? null;
}

/**
 * Start a run on this setlist. Null while one is still building: a second
 * cannot start. A cancelled run that has settled and is only showing its last
 * line gives way to the new one.
 */
export function startExportRun(runKey: string): AbortController | null {
  if (runs.get(runKey)?.view.exporting) return null;
  const controller = new AbortController();
  runs.set(runKey, { controller, view: { exporting: true, status: { phase: 'running', done: 0, total: 0 } } });
  emit();
  return controller;
}

/** This controller's run, if it is still the one on the setlist. */
function runOf(runKey: string, controller: AbortController): Run | null {
  const run = runs.get(runKey);
  return run?.controller === controller ? run : null;
}

export function reportExportProgress(runKey: string, controller: AbortController, done: number, total: number): void {
  const run = runOf(runKey, controller);
  if (!run || controller.signal.aborted) return;
  setView(run, { exporting: true, status: { phase: 'running', done, total } });
}

/** Cancel the run still building on this setlist, if any: its signal aborts and its line says so. */
export function cancelExportRun(runKey: string): void {
  const run = runs.get(runKey);
  if (!run || !run.view.exporting || run.controller.signal.aborted) return;
  run.controller.abort();
  setView(run, { exporting: true, status: { phase: 'cancelled' } });
}

/**
 * The build has settled. A run that was not cancelled goes at once; a
 * cancelled one keeps its line for `lingerMs`, and that timer removes only
 * its own run, never one started since.
 */
export function finishExportRun(runKey: string, controller: AbortController, lingerMs: number): void {
  const run = runOf(runKey, controller);
  if (!run) return;
  if (!controller.signal.aborted) {
    runs.delete(runKey);
    emit();
    return;
  }
  setView(run, { exporting: false, status: { phase: 'cancelled' } });
  setTimeout(() => {
    if (runs.get(runKey) !== run) return;
    runs.delete(runKey);
    emit();
  }, lingerMs);
}

/** Tests only: forget every run, as a page load does. */
export function resetExportRunsForTest(): void {
  runs.clear();
  emit();
}
