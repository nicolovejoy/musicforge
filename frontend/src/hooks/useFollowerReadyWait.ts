import { useEffect, useRef, useState } from 'react';
import {
  followerAwaitsReady,
  followerReadyWaitMsLeft,
  type FollowerReadySignals,
} from '@/utils/followerReadyWaitLogic';

/**
 * True while a Groove Sync follower must hold its first hosted chart back for
 * the catalog and the on-device renderer.
 *
 * One clock per follower view: it starts the first time this says wait, is not
 * restarted by a chart change, and once the bound has run out it never says wait
 * again. The timer is armed only while waiting and cleared on ready and unmount.
 */
export function useFollowerReadyWait(signals: FollowerReadySignals): boolean {
  const [expired, setExpired] = useState(false);
  const startedAt = useRef<number | null>(null);
  const awaiting = followerAwaitsReady({ ...signals, waitExpired: expired });

  useEffect(() => {
    if (!awaiting) return;
    if (startedAt.current === null) startedAt.current = Date.now();
    const timer = setTimeout(
      () => setExpired(true),
      followerReadyWaitMsLeft(startedAt.current, Date.now()),
    );
    return () => clearTimeout(timer);
  }, [awaiting]);

  return awaiting;
}
