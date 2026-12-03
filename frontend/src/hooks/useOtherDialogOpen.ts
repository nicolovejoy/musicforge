import { useSyncExternalStore } from 'react';
import { otherDialogOpen, subscribeDialogStack } from '@/utils/dialogStack';

/**
 * Is any dialog on the modal stack other than the one registered under `id`
 * (`useDialogChrome`'s `stackId`)? For a dialog that opens by itself: it must
 * not stack on a dialog some page owns, and it must not hold itself back by
 * being on the stack. The hook only reads the stack; see `useAnyDialogOpen`
 * for why the snapshot is a boolean.
 */
export function useOtherDialogOpen(id: string): boolean {
  return useSyncExternalStore(
    subscribeDialogStack,
    () => otherDialogOpen(id),
    () => false,
  );
}
