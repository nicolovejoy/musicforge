import { describe, it, expect } from 'vitest';
import { joinBadgeState, joinBadgeLabel, joinBadgeAriaLabel, joinBadgeTopClass } from './joinBadgeLogic';
import type { GrooveSyncSession } from '@/services/grooveSyncService';

const session = (leaderId: string, leaderName: string): GrooveSyncSession => ({
  groupId: `g-${leaderId}`,
  sessionId: leaderId,
  leaderId,
  leaderName,
  startedAt: new Date(0),
  lastActivityAt: new Date(0),
  currentSong: null,
  participants: {},
} as unknown as GrooveSyncSession);

const idle = { isLeading: false, isFollowing: false, onHome: false, dialogOpen: false };

describe('joinBadgeState', () => {
  it('is null with nothing joinable', () => {
    expect(joinBadgeState([], idle)).toBeNull();
  });

  it('offers the single joinable session', () => {
    const eric = session('eric', 'Eric');
    expect(joinBadgeState([eric], idle)).toEqual({ kind: 'single', session: eric });
  });

  it('counts two or more as multi', () => {
    const state = joinBadgeState([session('eric', 'Eric'), session('chris', 'Chris')], idle);
    expect(state).toEqual({ kind: 'multi', count: 2 });
  });

  it('hides while following, while leading, and on Home', () => {
    const eric = session('eric', 'Eric');
    expect(joinBadgeState([eric], { ...idle, isFollowing: true })).toBeNull();
    expect(joinBadgeState([eric], { ...idle, isLeading: true })).toBeNull();
    expect(joinBadgeState([eric], { ...idle, onHome: true })).toBeNull();
  });

  // #418: it used to paint across the top of every sheet and modal.
  it('hides while a dialog is open, single or multi', () => {
    const eric = session('eric', 'Eric');
    const chris = session('chris', 'Chris');
    expect(joinBadgeState([eric], { ...idle, dialogOpen: true })).toBeNull();
    expect(joinBadgeState([eric, chris], { ...idle, dialogOpen: true })).toBeNull();
  });

  it('comes back when the last dialog closes', () => {
    const eric = session('eric', 'Eric');
    expect(joinBadgeState([eric], { ...idle, dialogOpen: false })).toEqual({ kind: 'single', session: eric });
  });
});

describe('joinBadgeLabel', () => {
  it('names the single leader', () => {
    expect(joinBadgeLabel({ kind: 'single', session: session('eric', 'Eric') })).toBe('Eric is leading · Follow');
  });

  it('falls back to Someone when the leader has no name', () => {
    expect(joinBadgeLabel({ kind: 'single', session: session('x', '') })).toBe('Someone is leading · Follow');
  });

  it('counts multiple leaders', () => {
    expect(joinBadgeLabel({ kind: 'multi', count: 3 })).toBe('3 leading · Choose');
  });
});

describe('joinBadgeAriaLabel', () => {
  it('describes the action', () => {
    expect(joinBadgeAriaLabel({ kind: 'single', session: session('eric', 'Eric') })).toBe('Follow Eric');
    expect(joinBadgeAriaLabel({ kind: 'multi', count: 2 })).toBe('Choose a leader');
  });
});

describe('joinBadgeTopClass', () => {
  it('hugs the top edge inside the chart viewer', () => {
    expect(joinBadgeTopClass(true)).toBe('top-2');
  });

  it('sits under the TopNav elsewhere', () => {
    expect(joinBadgeTopClass(false)).toBe('top-14');
  });
});
