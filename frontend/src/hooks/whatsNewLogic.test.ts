import { describe, it, expect } from 'vitest';
import { buildState, computeChanges, shouldAutoOpenWhatsNew, shouldAutoCloseWhatsNew, shouldShowLibraryBadge } from './whatsNewLogic';
import type { LibraryPassResult } from '@/utils/deviceLibraryLogic';
import type { SongSummary } from '@/types/catalog';

function song(title: string, core_modified?: string): SongSummary {
  return { title, core_modified } as SongSummary;
}

// ============================================================================
// buildState
// ============================================================================

describe('buildState', () => {
  it('returns empty object for empty catalog', () => {
    expect(buildState([])).toEqual({});
  });

  it('maps title → core_modified', () => {
    const catalog = [song('Blues in C', '2026-03-01'), song('Autumn Leaves', '2026-02-15')];
    expect(buildState(catalog)).toEqual({
      'Blues in C': '2026-03-01',
      'Autumn Leaves': '2026-02-15',
    });
  });

  it('uses empty string when core_modified is undefined', () => {
    const catalog = [song('No Date Song')];
    expect(buildState(catalog)).toEqual({ 'No Date Song': '' });
  });

  it('handles duplicate titles (last wins)', () => {
    const catalog = [song('Dup', '2026-01-01'), song('Dup', '2026-03-01')];
    expect(buildState(catalog)).toEqual({ Dup: '2026-03-01' });
  });

  // Review finding #6: a Drive chart (drv: song_id) has no core_modified.
  // If its title collides with a real catalog song and buildState let it
  // stamp state[title] = '', the real song's own next diff would see any
  // non-empty core_modified compare greater than '' and be flagged
  // "updated" forever — regardless of which array position it lands in.
  it('a title-colliding Drive chart never overwrites the real song\'s state, in either array order', () => {
    const real = song('Body and Soul', '2026-08-01');
    const driveChart = { title: 'Body and Soul', song_id: 'drv:f1', core_modified: '2026-09-09' } as SongSummary;
    expect(buildState([real, driveChart])).toEqual({ 'Body and Soul': '2026-08-01' });
    expect(buildState([driveChart, real])).toEqual({ 'Body and Soul': '2026-08-01' });
  });
});

// ============================================================================
// computeChanges
// ============================================================================

describe('computeChanges', () => {
  it('returns empty when catalog matches known state', () => {
    const catalog = [song('A', '2026-01-01'), song('B', '2026-02-01')];
    const known = { A: '2026-01-01', B: '2026-02-01' };
    const result = computeChanges(catalog, known);
    expect(result.newSongs).toEqual([]);
    expect(result.updatedSongs).toEqual([]);
  });

  it('detects new songs (not in known state)', () => {
    const catalog = [song('Old', '2026-01-01'), song('Brand New', '2026-03-10')];
    const known = { Old: '2026-01-01' };
    const result = computeChanges(catalog, known);
    expect(result.newSongs).toHaveLength(1);
    expect(result.newSongs[0].title).toBe('Brand New');
    expect(result.updatedSongs).toHaveLength(0);
  });

  it('detects updated songs (newer core_modified)', () => {
    const catalog = [song('Updated', '2026-03-15')];
    const known = { Updated: '2026-01-01' };
    const result = computeChanges(catalog, known);
    expect(result.updatedSongs).toHaveLength(1);
    expect(result.updatedSongs[0].title).toBe('Updated');
    expect(result.newSongs).toHaveLength(0);
  });

  it('ignores songs with same or older core_modified', () => {
    const catalog = [song('Same', '2026-01-01'), song('Older', '2025-12-01')];
    const known = { Same: '2026-01-01', Older: '2026-01-01' };
    const result = computeChanges(catalog, known);
    expect(result.newSongs).toHaveLength(0);
    expect(result.updatedSongs).toHaveLength(0);
  });

  it('sorts new songs by core_modified descending', () => {
    const catalog = [song('Early', '2026-01-01'), song('Late', '2026-03-01'), song('Mid', '2026-02-01')];
    const known = {};
    const result = computeChanges(catalog, known);
    expect(result.newSongs.map(s => s.title)).toEqual(['Late', 'Mid', 'Early']);
  });

  it('sorts updated songs by core_modified descending', () => {
    const catalog = [song('A', '2026-02-01'), song('B', '2026-03-01')];
    const known = { A: '2026-01-01', B: '2026-01-01' };
    const result = computeChanges(catalog, known);
    expect(result.updatedSongs.map(s => s.title)).toEqual(['B', 'A']);
  });

  it('handles mix of new and updated', () => {
    const catalog = [song('Existing', '2026-03-01'), song('New One', '2026-02-01')];
    const known = { Existing: '2026-01-01' };
    const result = computeChanges(catalog, known);
    expect(result.newSongs).toHaveLength(1);
    expect(result.newSongs[0].title).toBe('New One');
    expect(result.updatedSongs).toHaveLength(1);
    expect(result.updatedSongs[0].title).toBe('Existing');
  });

  it('does not flag song as updated when core_modified is undefined', () => {
    const catalog = [song('No Date')];
    const known = { 'No Date': '2026-01-01' };
    const result = computeChanges(catalog, known);
    expect(result.updatedSongs).toHaveLength(0);
  });

  it('handles empty catalog', () => {
    const result = computeChanges([], { A: '2026-01-01' });
    expect(result.newSongs).toEqual([]);
    expect(result.updatedSongs).toEqual([]);
  });

  // Drive slice 1 (catalogMergeLogic.ts): a chart the user just uploaded
  // enters the merged catalog with a `drv:` song_id and a fresh updated_at,
  // and must never be reported as new or updated — that would announce the
  // user's own upload back to them as an "Updated Charts" notification.
  it('ignores a drv: chart with a fresh updated_at, even when unknown', () => {
    const driveChart = { title: 'My Upload', song_id: 'drv:f1', core_modified: '2026-09-09' } as SongSummary;
    const result = computeChanges([driveChart], {});
    expect(result.newSongs).toEqual([]);
    expect(result.updatedSongs).toEqual([]);
  });

  it('ignores a drv: chart even when its known state entry is older', () => {
    const driveChart = { title: 'My Upload', song_id: 'drv:f1', core_modified: '2026-09-09' } as SongSummary;
    const known = { 'My Upload': '2026-01-01' };
    const result = computeChanges([driveChart], known);
    expect(result.newSongs).toEqual([]);
    expect(result.updatedSongs).toEqual([]);
  });

  // Review finding #6, end to end: a title collision must not produce a
  // re-announcement across a dismiss cycle (buildState snapshot -> next
  // computeChanges against that snapshot).
  it('a title collision produces no re-announcement across a dismiss cycle', () => {
    const real = song('Body and Soul', '2026-08-01');
    const driveChart = { title: 'Body and Soul', song_id: 'drv:f1', core_modified: '2026-09-09' } as SongSummary;
    const catalog = [real, driveChart];

    // "Dismiss" snapshots the current catalog into known state.
    const known = buildState(catalog);

    // Nothing about the real catalog song changed; the Drive chart is the
    // user's own and must stay silent regardless.
    const result = computeChanges(catalog, known);
    expect(result.newSongs).toEqual([]);
    expect(result.updatedSongs).toEqual([]);
  });
});

describe('What\'s New reads the holding capability table (chart library stage 1)', () => {
  const hosted = { title: 'All of Me', song_id: 'id-aom', default_key: 'c', core_modified: '2026-01-02' } as SongSummary;
  const mine = { title: 'All of Me', song_id: 'drv:f1', default_key: 'c', format: 'barstock', chart_content: '| C |' } as SongSummary;
  const scan = { title: 'Scan', song_id: 'drv:f2', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'f2' } as SongSummary;

  it('no Drive-held chart of any form is ever new or updated, and none stamps the state', () => {
    expect(buildState([hosted, mine, scan])).toEqual({ 'All of Me': '2026-01-02' });
    expect(computeChanges([hosted, mine, scan], {})).toEqual({ newSongs: [hosted], updatedSongs: [] });
  });
});

// ============================================================================
// shouldAutoOpenWhatsNew / shouldAutoCloseWhatsNew
// ============================================================================

describe('shouldAutoOpenWhatsNew', () => {
  const ready = { hasUpdates: true, shelfReady: true, alreadyShown: false, pathname: '/browse', onDeviceLibrary: false, onDeviceLibraryThisLoad: false, chartOpen: false };

  it('opens when there are updates and the shelf has settled', () => {
    expect(shouldAutoOpenWhatsNew(ready)).toBe(true);
  });

  it('waits while the shelf is still loading, even with updates', () => {
    expect(shouldAutoOpenWhatsNew({ ...ready, shelfReady: false })).toBe(false);
  });

  it('does not open with nothing to show', () => {
    expect(shouldAutoOpenWhatsNew({ ...ready, hasUpdates: false })).toBe(false);
  });

  it('opens once per app load', () => {
    expect(shouldAutoOpenWhatsNew({ ...ready, alreadyShown: true })).toBe(false);
  });

  it('stays shut on SongForge', () => {
    expect(shouldAutoOpenWhatsNew({ ...ready, pathname: '/songforge/edit/abc' })).toBe(false);
  });

  it('Updated Charts does not open by itself for someone on the device library', () => {
    expect(shouldAutoOpenWhatsNew({ hasUpdates: true, shelfReady: true, alreadyShown: false, pathname: '/', onDeviceLibrary: true, onDeviceLibraryThisLoad: true, chartOpen: false })).toBe(false);
  });

  it('and still does for everyone else', () => {
    expect(shouldAutoOpenWhatsNew({ hasUpdates: true, shelfReady: true, alreadyShown: false, pathname: '/', onDeviceLibrary: false, onDeviceLibraryThisLoad: false, chartOpen: false })).toBe(true);
  });

  it('does not open after the device library has been on in this page load, even if it is off now', () => {
    expect(shouldAutoOpenWhatsNew({ ...ready, onDeviceLibrary: false, onDeviceLibraryThisLoad: true })).toBe(false);
  });

  it('waits while a chart is open, and opens once it closes', () => {
    expect(shouldAutoOpenWhatsNew({ ...ready, chartOpen: true })).toBe(false);
    expect(shouldAutoOpenWhatsNew({ ...ready, chartOpen: false })).toBe(true);
  });
});

describe('shouldShowLibraryBadge', () => {
  const result: LibraryPassResult = { fetched: 3, replaced: 1, missing: 0, restamped: 0, dropped: 0, includeFetched: false, firstFill: false };
  const ready = {
    lastFetch: { seq: 2, result },
    shownSeq: 1,
    text: '2 new, 1 changed charts' as string | null,
    chartOpen: false,
    whatsNewOpen: false,
  };

  it('shows after an update that fetched charts', () => {
    expect(shouldShowLibraryBadge(ready)).toBe(true);
  });

  it('no badge before any fetch', () => {
    expect(shouldShowLibraryBadge({ ...ready, lastFetch: null })).toBe(false);
  });

  it('no badge after a first fill', () => {
    expect(shouldShowLibraryBadge({ ...ready, lastFetch: { seq: 2, result: { ...result, firstFill: true } } })).toBe(false);
  });

  it('no badge twice for one fetch', () => {
    expect(shouldShowLibraryBadge({ ...ready, shownSeq: 2 })).toBe(false);
    expect(shouldShowLibraryBadge({ ...ready, shownSeq: 3 })).toBe(false);
  });

  it('no badge with nothing new or changed to name', () => {
    expect(shouldShowLibraryBadge({ ...ready, text: null })).toBe(false);
  });

  it('no badge over an open chart or over Updated Charts', () => {
    expect(shouldShowLibraryBadge({ ...ready, chartOpen: true })).toBe(false);
    expect(shouldShowLibraryBadge({ ...ready, whatsNewOpen: true })).toBe(false);
  });

  it('shows once the chart closes, for a fetch that finished while it was open', () => {
    expect(shouldShowLibraryBadge({ ...ready, chartOpen: true })).toBe(false);
    expect(shouldShowLibraryBadge({ ...ready, chartOpen: false })).toBe(true);
  });
});

describe('shouldAutoCloseWhatsNew', () => {
  it('closes a self-opened modal whose list emptied', () => {
    expect(shouldAutoCloseWhatsNew('auto', false)).toBe(true);
  });

  it('keeps a self-opened modal that still has a list', () => {
    expect(shouldAutoCloseWhatsNew('auto', true)).toBe(false);
  });

  it('keeps a modal the user opened, list or not', () => {
    expect(shouldAutoCloseWhatsNew('manual', false)).toBe(false);
  });

  it('does nothing when the modal is closed', () => {
    expect(shouldAutoCloseWhatsNew(false, false)).toBe(false);
  });
});
