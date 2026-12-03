import { useSyncExternalStore } from 'react';
import { dialogDepth, subscribeDialogStack } from '@/utils/dialogStack';

/**
 * #418: is any dialog currently on the modal stack?
 *
 * The stack lives outside React (see `dialogStack.ts` for why), so React reads
 * it through `useSyncExternalStore` rather than a context value. The snapshot
 * getter returns a boolean — a primitive — on purpose: returning a fresh object
 * or array would give the store a new identity on every call and spin the
 * component in a render loop.
 *
 * The third argument is the server/no-DOM snapshot; nothing can be open before
 * anything mounts, so it is `false`.
 */
export function useAnyDialogOpen(): boolean {
  return useSyncExternalStore(
    subscribeDialogStack,
    () => dialogDepth() > 0,
    () => false,
  );
}
