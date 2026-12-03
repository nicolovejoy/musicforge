import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  closeUnlessBusy,
  isImportBusy,
  releaseImportLock,
  tryAcquireImportLock,
} from './libraryImportBusyLogic';

afterEach(() => releaseImportLock());

describe('isImportBusy', () => {
  it('is busy while downloading or importing', () => {
    expect(isImportBusy('downloading')).toBe(true);
    expect(isImportBusy('importing')).toBe(true);
  });

  it('is not busy before, between or after a run', () => {
    expect(isImportBusy('ready')).toBe(false);
    expect(isImportBusy('done')).toBe(false);
  });
});

describe('closeUnlessBusy', () => {
  it('passes the close through when nothing is running', () => {
    const onClose = vi.fn();
    closeUnlessBusy(false, onClose)();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('swallows the close while a run is in flight', () => {
    const onClose = vi.fn();
    closeUnlessBusy(true, onClose)();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('the one-import-at-a-time lock', () => {
  it('hands the lock out once until it is released', () => {
    expect(tryAcquireImportLock()).toBe(true);
    expect(tryAcquireImportLock()).toBe(false);
    releaseImportLock();
    expect(tryAcquireImportLock()).toBe(true);
  });
});
