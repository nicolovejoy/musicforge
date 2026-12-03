import { describe, it, expect } from 'vitest';
import { mergeRoots, pickWriteRoot, readRootIds, sortRootsOldestFirst } from './driveRootLogic';
import type { DriveFileMeta } from './driveTypes';

const root = (id: string, createdTime?: string): DriveFileMeta => ({
  id, name: 'MusicForge', appProperties: { mfRoot: '1' }, ...(createdTime ? { createdTime } : {}),
});

describe('driveRootLogic', () => {
  it('sorts roots oldest first', () => {
    const sorted = sortRootsOldestFirst([root('new', '2026-09-10T00:00:00Z'), root('old', '2026-01-01T00:00:00Z')]);
    expect(sorted.map((r) => r.id)).toEqual(['old', 'new']);
  });

  it('orders two roots created at the same instant by id, so every session agrees', () => {
    const same = '2026-09-17T00:00:00Z';
    expect(readRootIds([root('b', same), root('a', same)])).toEqual(['a', 'b']);
    expect(readRootIds([root('a', same), root('b', same)])).toEqual(['a', 'b']);
  });

  it('treats an undated root as the newest, never the oldest', () => {
    expect(pickWriteRoot([root('undated'), root('dated', '2026-09-17T00:00:00Z')])?.id).toBe('dated');
    expect(readRootIds([root('undated'), root('dated', '2026-09-17T00:00:00Z')])).toEqual(['dated', 'undated']);
  });

  it('picks the oldest as the write target and returns null when there is none', () => {
    expect(pickWriteRoot([root('new', '2026-09-10T00:00:00Z'), root('old', '2026-01-01T00:00:00Z')])?.id).toBe('old');
    expect(pickWriteRoot([])).toBeNull();
  });

  it('lists every root for reading, not just the write target', () => {
    expect(readRootIds([root('new', '2026-09-10T00:00:00Z'), root('old', '2026-01-01T00:00:00Z')])).toEqual(['old', 'new']);
  });

  it('merges lookup results with a just-created folder without double-counting it', () => {
    const created = root('created', '2026-09-17T00:00:00Z');
    const merged = mergeRoots([root('old', '2026-01-01T00:00:00Z'), created], [created]);
    expect(merged.map((r) => r.id).sort()).toEqual(['created', 'old']);
  });
});
