import { setImmediate } from 'node:timers'
import { afterEach, vi } from 'vitest'

// RTL registers its own afterEach(cleanup) only when `globals: true`, which this
// config leaves off. Without it every render() leaks into the next test and
// screen.getByRole throws "multiple elements found". The default environment is
// node; only files that opt into jsdom have a document, so the import is lazy.
afterEach(async () => {
  if (typeof document === 'undefined') return
  const { cleanup } = await import('@testing-library/react')
  cleanup()
  // Let go of the unmounted DOM (#864). Without these two steps a DOM test
  // file keeps every tree it ever rendered until the file ends:
  // BarstockPagedBody.test.tsx held 2.1 GB by its last test and ran a CI
  // worker out of heap.
  //
  // 1. Vitest keeps every mock for the whole file, and a spy on a DOM method
  //    records each call's `this` (mock.instances, mock.contexts). Restoring
  //    the spy does not drop them; clearing does. Implementations stay.
  vi.clearAllMocks()
  // 2. happy-dom caches query results behind WeakRefs, and V8 keeps every
  //    WeakRef target that was dereferenced alive until the current job
  //    ends, which in Node means a macrotask. Synchronous tests run as one
  //    promise chain, so the job never ends unless a hook yields.
  //    node:timers, not the global, so a file on fake timers cannot stall it.
  await new Promise<void>(resolve => setImmediate(resolve))
})
