// Whether a newer build of the app has arrived while this page keeps the old one.
//
// Written only by serviceWorkerRegistration.ts, when a new deploy's worker has
// taken over and the page was not reloaded (it is one somebody is using, see
// shellReloadLogic.ts). Read by whatever tells the person a newer version is
// ready. Imports nothing from the app, so a component can read it in any test.
// It never goes back to false: the only way to the newer app is a reload.

let ready = false;
const listeners = new Set<() => void>();

export function isNewVersionReady(): boolean {
  return ready;
}

/** useSyncExternalStore-shaped: returns the unsubscribe. */
export function subscribeNewVersionReady(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function markNewVersionReady(): void {
  if (ready) return;
  ready = true;
  listeners.forEach((listener) => listener());
}

/** Test seam: forget that a newer version arrived, and who was listening. */
export function _resetNewVersionReadyForTests(): void {
  ready = false;
  listeners.clear();
}
