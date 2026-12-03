import { defineConfig } from 'vitest/config';

// Every rules file resets the one emulator project (`clearFirestore`) in its
// beforeEach. Run in parallel, one file's reset wiped another's seed mid-test
// (publishers' "a second user cannot overwrite a claimed slug" failed that way
// on unmodified main, 2026-10-20). One file at a time.
export default defineConfig({
  test: {
    fileParallelism: false,
  },
});
