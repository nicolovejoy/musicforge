/** Trailing-edge debounce: `call()` schedules `fn` after `delayMs`; repeated
 *  calls within the window reset the timer so `fn` runs once after the burst.
 *  `cancel()` drops any pending invocation (use in effect cleanup). */
export function trailingDebounce(fn: () => void, delayMs: number): { call: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    call() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn();
      }, delayMs);
    },
    cancel() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
