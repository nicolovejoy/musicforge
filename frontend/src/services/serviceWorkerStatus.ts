// Service-worker outcome for this page load (#359, Web).
//
// One place the app reads whether this visitor got a service worker. Written
// only by serviceWorkerRegistration.ts; read by the Save offline control so a
// visitor with no service worker is told offline is unavailable instead of
// being shown a save that cannot boot the app with no network.
//
//   pending      — registration not settled yet (and always, in dev and e2e:
//                  the plugin's dev module never registers or calls back)
//   registered   — sw.js registered
//   unavailable  — no service worker API, or the registration was refused

export type ServiceWorkerStatus = 'pending' | 'registered' | 'unavailable';

let status: ServiceWorkerStatus = 'pending';
const listeners = new Set<() => void>();

export function getServiceWorkerStatus(): ServiceWorkerStatus {
  return status;
}

/** useSyncExternalStore-shaped: returns the unsubscribe. */
export function subscribeServiceWorkerStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setServiceWorkerStatus(next: ServiceWorkerStatus): void {
  if (next === status) return;
  status = next;
  listeners.forEach((listener) => listener());
}
