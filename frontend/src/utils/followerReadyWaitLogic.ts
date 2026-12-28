/**
 * Whether a Groove Sync follower's first hosted chart should wait a moment
 * before it is drawn.
 *
 * A hosted chart drawn before the catalog and the on-device renderer are in
 * resolves to the generate route with no entry, so it goes to the server by
 * title and is never redrawn on the device: its load key does not change when
 * the entry lands (issue #44). Waiting briefly lets the shelf and the renderer
 * arrive first.
 *
 * The ruling's three limits:
 *  1. The wait is at most 2 seconds (the render switch's bound).
 *  2. It happens only when something is not ready: a hosted chart with the
 *     shelf and the renderer both ready is drawn at once.
 *  3. After the bound the chart is drawn as it is today, by the server route.
 *
 * Pure: no React, no timers. The clock is owned by `useFollowerReadyWait`.
 */
import { GLOBAL_SWITCH_WAIT_MS } from '@/contexts/globalSwitchLogic';
import type { FollowerChart } from './grooveSyncFollowerLogic';

/** The longest a follower holds a hosted chart back: the render switch's bound. */
export const FOLLOWER_READY_WAIT_MS = GLOBAL_SWITCH_WAIT_MS;

export interface FollowerReadySignals {
  chart: FollowerChart | null;
  shelfReady: boolean;
  renderReady: boolean;
}

/** True while a hosted chart should be held back: shelf or renderer not ready and the bound not yet spent. */
export function followerAwaitsReady(signals: FollowerReadySignals & { waitExpired: boolean }): boolean {
  const { chart, shelfReady, renderReady, waitExpired } = signals;
  if (chart?.kind !== 'generate') return false;
  if (shelfReady && renderReady) return false;
  return !waitExpired;
}

/** Milliseconds of the bound still to run, clamped to [0, FOLLOWER_READY_WAIT_MS]. */
export function followerReadyWaitMsLeft(startedAt: number, now: number): number {
  const left = startedAt + FOLLOWER_READY_WAIT_MS - now;
  return Math.min(FOLLOWER_READY_WAIT_MS, Math.max(0, left));
}
