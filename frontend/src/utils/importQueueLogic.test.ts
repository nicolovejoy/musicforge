import { describe, expect, it } from 'vitest';
import copy from '@/content/pdfDetails.json';
import { DuplicateBytesError, DuplicateCollectionError, DuplicateTitleError } from '@/storage/chartStore';
import { DriveError, type StoredCollection } from '@/storage/driveTypes';
import type { ImportItem } from './importReviewLogic';
import {
  EMPTY_QUEUE,
  importFailureOf,
  nextWaiting,
  queueProgress,
  queueReducer,
  type QueueState,
} from './importQueueLogic';

function item(n: number): ImportItem {
  return {
    rowId: `row-${n}`,
    fileName: `File ${n}.pdf`,
    title: `Song ${n}`,
    pageKey: 'c',
    pages: 1,
    details: { writtenFor: 'C' },
  };
}

const started = (count: number): QueueState =>
  queueReducer(EMPTY_QUEUE, { type: 'START', items: Array.from({ length: count }, (_, i) => item(i)) });

describe('queueReducer', () => {
  it('START makes every item waiting, keeping its fields', () => {
    const s = started(2);
    expect(s.items.map((i) => i.status)).toEqual(['waiting', 'waiting']);
    expect(s.items[1]).toMatchObject({ rowId: 'row-1', title: 'Song 1', fileName: 'File 1.pdf' });
    expect(s.stopping).toBe(false);
  });

  it('nextWaiting gives the first waiting item, then null while stopping', () => {
    let s = started(2);
    expect(nextWaiting(s)?.rowId).toBe('row-0');
    s = queueReducer(s, { type: 'SAVING', rowId: 'row-0' });
    expect(nextWaiting(s)?.rowId).toBe('row-1');
    s = queueReducer(s, { type: 'STOP' });
    expect(s.stopping).toBe(true);
    expect(nextWaiting(s)).toBeNull();
  });

  it('STOPPED fails every waiting item as stopped and ends stopping; a saving item is left', () => {
    let s = started(3);
    s = queueReducer(s, { type: 'SAVING', rowId: 'row-0' });
    s = queueReducer(s, { type: 'STOP' });
    s = queueReducer(s, { type: 'SAVED', rowId: 'row-0' });
    s = queueReducer(s, { type: 'STOPPED' });
    expect(s.stopping).toBe(false);
    expect(s.items.map((i) => [i.status, i.failure])).toEqual([
      ['saved', undefined],
      ['failed', 'stopped'],
      ['failed', 'stopped'],
    ]);
  });

  it('FAILED records the failure; SAVED after a retry clears it', () => {
    let s = started(1);
    s = queueReducer(s, { type: 'SAVING', rowId: 'row-0' });
    s = queueReducer(s, { type: 'FAILED', rowId: 'row-0', failure: 'network' });
    expect(s.items[0]).toMatchObject({ status: 'failed', failure: 'network' });
    s = queueReducer(s, { type: 'RETRY', rowId: 'row-0' });
    expect(s.items[0].status).toBe('waiting');
    expect(s.items[0].failure).toBeUndefined();
    s = queueReducer(s, { type: 'SAVED', rowId: 'row-0' });
    expect(s.items[0].status).toBe('saved');
    expect(s.items[0].failure).toBeUndefined();
  });

  it('RETRY turns only a failed item waiting', () => {
    let s = started(2);
    s = queueReducer(s, { type: 'SAVED', rowId: 'row-0' });
    expect(queueReducer(s, { type: 'RETRY', rowId: 'row-0' })).toBe(s);
    expect(queueReducer(s, { type: 'RETRY', rowId: 'row-9' })).toBe(s);
  });

  it('RETRY_ALL turns failed items waiting and leaves saved ones', () => {
    let s = started(3);
    s = queueReducer(s, { type: 'SAVED', rowId: 'row-0' });
    s = queueReducer(s, { type: 'FAILED', rowId: 'row-1', failure: 'quota' });
    s = queueReducer(s, { type: 'FAILED', rowId: 'row-2', failure: 'stopped' });
    s = queueReducer(s, { type: 'RETRY_ALL' });
    expect(s.items.map((i) => i.status)).toEqual(['saved', 'waiting', 'waiting']);
    expect(s.items.every((i) => i.failure === undefined)).toBe(true);
  });

  it('STOP with nothing waiting or saving changes nothing', () => {
    let s = started(1);
    s = queueReducer(s, { type: 'SAVED', rowId: 'row-0' });
    expect(queueReducer(s, { type: 'STOP' })).toBe(s);
    expect(queueReducer(EMPTY_QUEUE, { type: 'STOP' })).toBe(EMPTY_QUEUE);
  });

  it('an unknown row id changes nothing', () => {
    const s = started(1);
    expect(queueReducer(s, { type: 'SAVING', rowId: 'nope' })).toBe(s);
    expect(queueReducer(s, { type: 'FAILED', rowId: 'nope', failure: 'other' })).toBe(s);
  });
});

describe('a PDF with many songs on the queue', () => {
  const saved: StoredCollection = {
    id: 'abc', title: 'Standards Vol 1', sha256: 'h', pages: 12, contentsId: 'contents-1',
    entries: [{ id: 'e1', title: 'Wave', first: 2, last: 3 }], nextEntry: 2,
    createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z',
  };

  it('SAVED with a collection keeps it on the item as savedCollection', () => {
    const s = queueReducer(started(2), { type: 'SAVED', rowId: 'row-1', collection: saved });
    expect(s.items[1]).toMatchObject({ status: 'saved', savedCollection: saved });
    expect(s.items[0]).not.toHaveProperty('savedCollection');
    const plain = queueReducer(started(1), { type: 'SAVED', rowId: 'row-0' });
    expect(plain.items[0]).not.toHaveProperty('savedCollection');
  });

  it('SETLIST_NOT_MADE flags a saved item only', () => {
    let s = queueReducer(started(2), { type: 'SAVED', rowId: 'row-0', collection: saved });
    s = queueReducer(s, { type: 'SETLIST_NOT_MADE', rowId: 'row-0' });
    expect(s.items[0]).toMatchObject({ status: 'saved', savedCollection: saved, setlistNotMade: true });
    const waiting = queueReducer(s, { type: 'SETLIST_NOT_MADE', rowId: 'row-1' });
    expect(waiting).toBe(s);
    expect(waiting.items[1]).not.toHaveProperty('setlistNotMade');
  });
});

describe('queueProgress', () => {
  it('counts saved and failed against the total, and is active while any item waits or saves', () => {
    expect(queueProgress(EMPTY_QUEUE)).toEqual({ saved: 0, failed: 0, total: 0, active: false });
    let s = started(4);
    expect(queueProgress(s)).toEqual({ saved: 0, failed: 0, total: 4, active: true });
    s = queueReducer(s, { type: 'SAVED', rowId: 'row-0' });
    s = queueReducer(s, { type: 'FAILED', rowId: 'row-1', failure: 'other' });
    s = queueReducer(s, { type: 'SAVING', rowId: 'row-2' });
    expect(queueProgress(s)).toEqual({ saved: 1, failed: 1, total: 4, active: true });
    s = queueReducer(s, { type: 'SAVED', rowId: 'row-2' });
    s = queueReducer(s, { type: 'SAVED', rowId: 'row-3' });
    expect(queueProgress(s)).toEqual({ saved: 3, failed: 1, total: 4, active: false });
  });
});

describe('importFailureOf', () => {
  it('reads each error as the failure the saving view names', () => {
    expect(importFailureOf(new DuplicateTitleError('x', true))).toBe('duplicate');
    expect(importFailureOf(new DuplicateTitleError('x'))).toBe('duplicate');
    expect(importFailureOf(new DriveError('network', 'x'))).toBe('network');
    expect(importFailureOf(new DriveError('quota', 'x'))).toBe('quota');
    expect(importFailureOf(new DriveError('unauthorized', 'x'))).toBe('reconnect');
    expect(importFailureOf(new DriveError('unknown', 'x'))).toBe('other');
    expect(importFailureOf(new Error('Storage is not connected'))).toBe('reconnect');
    expect(importFailureOf(new TypeError('Failed to fetch'))).toBe('network');
    expect(importFailureOf(new Error('boom'))).toBe('other');
    expect(importFailureOf('x')).toBe('other');
    expect(importFailureOf(undefined)).toBe('other');
  });

  it('a title clash is always duplicate, however the error reached us', () => {
    expect(importFailureOf(new DuplicateTitleError('Wave', false))).toBe('duplicate');
    expect(importFailureOf(new DuplicateTitleError('Wave', true))).toBe('duplicate');
    // A DuplicateTitleError seen by name only (another bundle's copy of the class) reads the same way.
    const byName = Object.assign(new Error('dup'), { name: 'DuplicateTitleError' });
    expect(importFailureOf(byName)).toBe('duplicate');
    expect(copy.import.saving.failure).not.toHaveProperty('titleTaken');
    expect(copy.import.saving.failure.duplicate).toBe('Already in your charts.');
  });

  it('a PDF with many songs already held is duplicate, however the error reached us', () => {
    expect(importFailureOf(new DuplicateCollectionError('Standards Vol 1'))).toBe('duplicate');
    const byName = Object.assign(new Error('dup'), { name: 'DuplicateCollectionError' });
    expect(importFailureOf(byName)).toBe('duplicate');
  });

  it('the same bytes already held is duplicate, however the error reached us, and the queue says so', () => {
    expect(importFailureOf(new DuplicateBytesError('Standards Vol 1'))).toBe('duplicate');
    const byName = Object.assign(new Error('dup'), { name: 'DuplicateBytesError' });
    expect(importFailureOf(byName)).toBe('duplicate');
    expect(copy.import.saving.failure[importFailureOf(byName)]).toBe('Already in your charts.');
  });
});
