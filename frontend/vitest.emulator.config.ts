import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.emulator.test.ts'],
    // Suites reset the same demo database; never clear another suite's fixtures.
    fileParallelism: false,
  },
});
