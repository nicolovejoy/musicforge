import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  cancelExportRun, exportRunKey, exportRunView, finishExportRun, reportExportProgress, resetExportRunsForTest, startExportRun, subscribeExportRuns,
} from './setlistExportRuns';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { resetExportRunsForTest(); vi.useRealTimers(); });

describe('setlistExportRuns (#1014)', () => {
  it('a setlist has no run until one starts', () => {
    expect(exportRunView('a')).toBeNull();
  });

  it('a second run cannot start on a setlist while the first is building; another setlist can', () => {
    const first = startExportRun('a');
    expect(first).not.toBeNull();
    expect(exportRunView('a')).toEqual({ exporting: true, status: { phase: 'running', done: 0, total: 0 } });

    expect(startExportRun('a')).toBeNull();
    expect(startExportRun('b')).not.toBeNull();
  });

  it('progress replaces the view and tells subscribers; the view is the same object in between', () => {
    const controller = startExportRun('a')!;
    const listener = vi.fn();
    const unsubscribe = subscribeExportRuns(listener);

    const before = exportRunView('a');
    expect(exportRunView('a')).toBe(before);
    reportExportProgress('a', controller, 2, 5);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(exportRunView('a')).toEqual({ exporting: true, status: { phase: 'running', done: 2, total: 5 } });
    unsubscribe();
    reportExportProgress('a', controller, 3, 5);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('a run that finishes uncancelled is gone at once and a new one can start', () => {
    const controller = startExportRun('a')!;
    finishExportRun('a', controller, 2000);

    expect(exportRunView('a')).toBeNull();
    expect(startExportRun('a')).not.toBeNull();
  });

  it('Cancel aborts the signal and says so, and the run still blocks a second until it settles', () => {
    const controller = startExportRun('a')!;
    cancelExportRun('a');

    expect(controller.signal.aborted).toBe(true);
    expect(exportRunView('a')).toEqual({ exporting: true, status: { phase: 'cancelled' } });
    expect(startExportRun('a')).toBeNull();
    // Progress from the read that was under way does not bring the count back.
    reportExportProgress('a', controller, 1, 3);
    expect(exportRunView('a')!.status).toEqual({ phase: 'cancelled' });
  });

  it('a cancelled run that settles frees Export, keeps its line for the linger, then goes', () => {
    const controller = startExportRun('a')!;
    cancelExportRun('a');
    finishExportRun('a', controller, 2000);

    expect(exportRunView('a')).toEqual({ exporting: false, status: { phase: 'cancelled' } });
    vi.advanceTimersByTime(1999);
    expect(exportRunView('a')).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(exportRunView('a')).toBeNull();
  });

  it('the linger timer of a cancelled run does not remove a run started since', () => {
    const first = startExportRun('a')!;
    cancelExportRun('a');
    finishExportRun('a', first, 2000);

    const second = startExportRun('a');
    expect(second).not.toBeNull();
    vi.advanceTimersByTime(5000);

    expect(exportRunView('a')).toEqual({ exporting: true, status: { phase: 'running', done: 0, total: 0 } });
  });

  it('a stale controller cannot report on, or finish, the run that replaced it', () => {
    const first = startExportRun('a')!;
    cancelExportRun('a');
    finishExportRun('a', first, 2000);
    const second = startExportRun('a')!;

    reportExportProgress('a', first, 9, 9);
    finishExportRun('a', first, 2000);

    expect(exportRunView('a')).toEqual({ exporting: true, status: { phase: 'running', done: 0, total: 0 } });
    expect(second.signal.aborted).toBe(false);
  });

  it('Cancel with no run, or on a settled one, does nothing', () => {
    cancelExportRun('a');
    expect(exportRunView('a')).toBeNull();
  });
});

describe('exportRunKey (#1035)', () => {
  it('keeps one account\'s run apart from another\'s on the same setlist', () => {
    const nico = exportRunKey('nico', 'sl-1');
    const other = exportRunKey('pat', 'sl-1');
    expect(nico).not.toBe(other);
    expect(exportRunKey('nico', 'sl-1')).toBe(nico);
    expect(startExportRun(nico)).not.toBeNull();
    expect(exportRunView(other)).toBeNull();
    expect(startExportRun(other)).not.toBeNull();
    cancelExportRun(other);
    expect(exportRunView(nico)!.status).toEqual({ phase: 'running', done: 0, total: 0 });
  });

  it('no account is a key of its own, and ids holding the separator do not collide', () => {
    expect(exportRunKey(undefined, 'sl-1')).not.toBe(exportRunKey('', 'sl-1'));
    expect(exportRunKey(null, 'sl-1')).toBe(exportRunKey(undefined, 'sl-1'));
    expect(exportRunKey('a:b', 'c')).not.toBe(exportRunKey('a', 'b:c'));
  });
});
