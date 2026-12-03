import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

export default mergeConfig(viteConfig, defineConfig({
  test: {
    environment: 'node',
    // Pin the unit suite to the route: the Task 11 flip must not move unit tests.
    env: { VITE_CATALOG_SOURCE: 'api' },
    setupFiles: ['src/test/setup.ts'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'engine/**/*.test.mjs'],
    exclude: ['**/node_modules/**', '**/.git/**', '**/*.emulator.test.ts'],
    coverage: {
      // Prevent regression on well-tested files
      thresholds: {
        'src/components/metronomeReducer.ts': { statements: 95 },
        'src/contexts/grooveSyncReducer.ts': { statements: 95 },
      },
    },
  },
}))
