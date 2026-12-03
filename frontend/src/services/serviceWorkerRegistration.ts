// Service-worker registration, owned by the app (#359, Web).
//
// vite-plugin-pwa used to inject registerSW.js, a bare
// `navigator.serviceWorker.register('/sw.js')` with no catch. Any refusal —
// private mode, service workers disabled, a 4xx on sw.js, an extension or
// in-app browser that patches register() — became an unhandled rejection the
// dashboard showed as a bare "Rejected", and the visitor silently lost the
// offline app shell. vite.config.ts now sets injectRegister: null and main.tsx
// calls registerServiceWorker(), which goes through the plugin's own
// virtual:pwa-register (it catches the rejection and hands it to
// onRegisterError), records the outcome in serviceWorkerStatus.ts, and reports
// a failure once per page load with a message that names the condition.

import { registerSW } from 'virtual:pwa-register';
import { reportHandledError } from './errorCapture';
import { setServiceWorkerStatus } from './serviceWorkerStatus';

export const SERVICE_WORKER_UNAVAILABLE_PREFIX = 'Service worker unavailable: ';
export const SERVICE_WORKER_NOT_SUPPORTED = 'service workers are not supported';

let started = false;
let reported = false;

function reasonOf(error: unknown): { reason: string; stack?: string } {
  if (error instanceof Error) return { reason: error.message || error.name, stack: error.stack };
  try {
    return { reason: String(error) };
  } catch {
    return { reason: '(unstringifiable error)' };
  }
}

function markUnavailable(reason: string, stack?: string): void {
  setServiceWorkerStatus('unavailable');
  if (reported) return;
  reported = true;
  reportHandledError(`${SERVICE_WORKER_UNAVAILABLE_PREFIX}${reason}`, stack);
}

/** Call once from main.tsx. Never throws; later calls are no-ops. */
export function registerServiceWorker(): void {
  if (started) return;
  started = true;
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      // A browser with no service worker API (a private window, some in-app
      // browsers) is a fact about the visitor, not an error: record it for
      // the Save offline notice and keep it off the dashboard, which is for
      // a register() that was refused (#359).
      setServiceWorkerStatus('unavailable');
      return;
    }
    registerSW({
      // autoUpdate's default here is window.location.reload() when a new
      // deploy's worker activates. The injected script never reloaded an
      // open tab (a reload mid-gig loses the page), so neither do we: the new
      // worker still takes over through skipWaiting + clientsClaim.
      onNeedReload: () => {},
      onRegisteredSW: () => setServiceWorkerStatus('registered'),
      onRegisterError: (error: unknown) => {
        const { reason, stack } = reasonOf(error);
        markUnavailable(reason, stack);
      },
    });
  } catch (error) {
    const { reason, stack } = reasonOf(error);
    markUnavailable(reason, stack);
  }
}

/** Test seam: forget this page load's registration and outcome. */
export function _resetServiceWorkerRegistrationForTests(): void {
  started = false;
  reported = false;
  setServiceWorkerStatus('pending');
}
