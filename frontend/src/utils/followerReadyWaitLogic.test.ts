import { describe, it, expect } from 'vitest';
import { GLOBAL_SWITCH_WAIT_MS } from '@/contexts/globalSwitchLogic';
import type { SongSummary, BarstockSongSummary } from '@/types/catalog';
import type { FollowerChart } from './grooveSyncFollowerLogic';
import { FOLLOWER_READY_WAIT_MS, followerAwaitsReady, followerReadyWaitMsLeft } from './followerReadyWaitLogic';

const entry = { title: 'All of Me', default_key: 'c', song_id: 'id-aom', chart_id: 'neonscribe/all-of-me' } as SongSummary;
const bsEntry = { title: 'Blues', default_key: 'c', format: 'barstock', song_id: 'id-b', chart_content: '| C |' } as BarstockSongSummary;
const generateByTitle: FollowerChart = { kind: 'generate' };
const generateWithEntry: FollowerChart = { kind: 'generate', entry, holdingKind: 'hosted:lilypond' };

describe('FOLLOWER_READY_WAIT_MS', () => {
  it('is the render switch bound, 2 seconds', () => {
    expect(FOLLOWER_READY_WAIT_MS).toBe(GLOBAL_SWITCH_WAIT_MS);
    expect(FOLLOWER_READY_WAIT_MS).toBe(2000);
  });
});

describe('followerAwaitsReady', () => {
  const awaits = (chart: FollowerChart | null, shelfReady: boolean, renderReady: boolean, waitExpired = false) =>
    followerAwaitsReady({ chart, shelfReady, renderReady, waitExpired });

  it.each([
    ['generate by title', generateByTitle],
    ['generate with its entry', generateWithEntry],
  ])('%s: everything ready means no wait', (_name, chart) => {
    expect(awaits(chart, true, true)).toBe(false);
  });

  it.each([
    ['shelf not ready', false, true],
    ['renderer not ready', true, false],
    ['neither ready', false, false],
  ])('a hosted chart waits while the %s', (_name, shelfReady, renderReady) => {
    expect(awaits(generateByTitle, shelfReady, renderReady)).toBe(true);
    expect(awaits(generateWithEntry, shelfReady, renderReady)).toBe(true);
  });

  it('once the bound has run out, a hosted chart is drawn whatever is not ready (today\'s server route)', () => {
    expect(awaits(generateByTitle, false, false, true)).toBe(false);
  });

  it.each<[string, FollowerChart | null]>([
    ['no chart', null],
    ['pending', { kind: 'pending' }],
    ['not held', { kind: 'not-held' }],
    ['native BarStock', { kind: 'native', entry: bsEntry, holdingKind: 'hosted:barstock', differs: false }],
    ['a Drive LilyPond render', { kind: 'render', entry, holdingKind: 'drive:lilypond', differs: false }],
    ['a Drive PDF', { kind: 'drive-pdf', entry, holdingKind: 'drive:pdf', differs: false }],
    ['the chords view', { kind: 'chords', entry, sha256: 'h', holdingKind: 'hosted:lilypond', fallback: generateWithEntry }],
  ])('%s never waits on this', (_name, chart) => {
    expect(awaits(chart, false, false)).toBe(false);
  });
});

describe('followerReadyWaitMsLeft', () => {
  it.each([
    [1000, 1000, 2000],
    [1000, 1500, 1500],
    [1000, 3000, 0],
    [1000, 5000, 0],
    [1000, 900, 2000], // a clock that went backwards never gives more than the bound
  ])('started %i, now %i → %i ms left', (startedAt, now, left) => {
    expect(followerReadyWaitMsLeft(startedAt, now)).toBe(left);
  });
});
