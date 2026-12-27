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
import { markNewVersionReady, _resetNewVersionReadyForTests } from './newVersionStatus';
import { setServiceWorkerStatus } from './serviceWorkerStatus';
import { shouldReloadForNewShell } from './shellReloadLogic';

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

const SHELL_RELOAD_AT_KEY = 'musicforge:shell-reload-at';
const INPUT_EVENTS = ['pointerdown', 'keydown', 'touchstart'] as const;
let loadedAt = 0;
let interacted = false;

function onInput(): void {
  interacted = true;
  for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput, true);
}

function watchForInput(): void {
  if (typeof window === 'undefined') return;
  for (const type of INPUT_EVENTS) window.addEventListener(type, onInput, true);
}

/** Reload for a new app shell when the page is one nobody is using yet. Never throws: storage may be refused. */
function reloadForNewShell(): void {
  try {
    const now = Date.now();
    const last = Number(sessionStorage.getItem(SHELL_RELOAD_AT_KEY));
    const state = {
      interacted,
      msSinceLoad: now - loadedAt,
      pathname: window.location.pathname,
      msSinceLastReload: Number.isFinite(last) && last > 0 ? now - last : null,
    };
    if (!shouldReloadForNewShell(state)) {
      markNewVersionReady();
      return;
    }
    // Written before the reload: if storage refuses, there is no loop guard, so there is no reload.
    sessionStorage.setItem(SHELL_RELOAD_AT_KEY, String(now));
    window.location.reload();
  } catch {
    // The page keeps the old app until its next load; say so.
    markNewVersionReady();
  }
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
    loadedAt = Date.now();
    watchForInput();
    registerSW({
      // autoUpdate's default here is window.location.reload() whenever a new
      // deploy's worker activates, which loses the page mid-gig. We reload
      // only a page that just loaded and nobody has touched
      // (shellReloadLogic.ts), so the first load after a deploy shows the new
      // app; any other page keeps the old one until its next load. The new
      // worker takes over either way through skipWaiting + clientsClaim.
      onNeedReload: reloadForNewShell,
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
  if (typeof window !== 'undefined') for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput, true);
  interacted = false;
  setServiceWorkerStatus('pending');
  _resetNewVersionReadyForTests();
}
