import { useEffect } from 'react';
import { holdScreenAwake } from '@/utils/wakeLock';

/**
 * Hold a screen wake lock for the lifetime of the calling screen, so the
 * device does not dim and sleep while a chart is on stage.
 *
 * This existed inline and identical in PDFViewer and BarstockViewer, and was
 * MISSING from GrooveSyncFollower — which is its own full-screen react-pdf
 * renderer, not a wrapper around PDFViewer. A follower's Android tablet
 * therefore slept mid-tune while the leader played on, which is exactly the
 * moment nobody can reach over and tap the screen. Sharing one hook is what
 * stops the three copies drifting again.
 *
 * The lock itself (re-acquire on visible, no stacked locks, a late lock
 * released, absent API a no-op) is holdScreenAwake, shared with the library
 * import.
 */
export function useWakeLock(): void {
  useEffect(() => holdScreenAwake(), []);
}
