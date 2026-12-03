// #1019: wide Home. The logic and the why live in wideLayoutLogic.ts.
import { useSyncExternalStore } from 'react';
import { readWideLayout, subscribeWideLayout } from './wideLayoutLogic';

/** Read at render; re-renders only when the width crosses 1024 px. */
export function useWideLayout(): boolean {
  return useSyncExternalStore(
    subscribeWideLayout,
    () => readWideLayout(),
    () => false,
  );
}
