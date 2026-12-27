// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { RegisterSWOptions } from 'vite-plugin-pwa/types';

// The plugin's virtual module is replaced: each test decides what the
// registration does by calling the callbacks registerSW was handed.
const registerSW = vi.fn<(options?: RegisterSWOptions) => (reload?: boolean) => Promise<void>>();
vi.mock('virtual:pwa-register', () => ({ registerSW: (options?: RegisterSWOptions) => registerSW(options) }));

const reportHandledError = vi.fn();
vi.mock('./errorCapture', () => ({ reportHandledError: (...args: unknown[]) => reportHandledError(...args) }));

import { registerServiceWorker, _resetServiceWorkerRegistrationForTests } from './serviceWorkerRegistration';
import { getServiceWorkerStatus, subscribeServiceWorkerStatus } from './serviceWorkerStatus';
import { isNewVersionReady } from './newVersionStatus';

function lastOptions(): RegisterSWOptions {
  const options = registerSW.mock.calls.at(-1)?.[0];
  if (!options) throw new Error('registerSW was not called');
  return options;
}

describe('registerServiceWorker', () => {
  beforeEach(() => {
    _resetServiceWorkerRegistrationForTests();
    registerSW.mockReset();
    registerSW.mockReturnValue(async () => {});
    reportHandledError.mockReset();
    vi.stubGlobal('navigator', { serviceWorker: {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts pending and becomes registered when the registration resolves', () => {
    registerServiceWorker();
    expect(getServiceWorkerStatus()).toBe('pending');
    lastOptions().onRegisteredSW?.('/sw.js', undefined);
    expect(getServiceWorkerStatus()).toBe('registered');
    expect(reportHandledError).not.toHaveBeenCalled();
  });

  describe('when a new deploy takes over', () => {
    const reload = vi.fn();
    beforeEach(() => {
      reload.mockReset();
      sessionStorage.clear();
      vi.stubGlobal('location', { reload, pathname: '/' });
    });

    it('reloads a page that just loaded and was not touched, so the first load shows the new app', () => {
      registerServiceWorker();
      lastOptions().onNeedReload?.();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('keeps the page where it is once the person has tapped', () => {
      registerServiceWorker();
      window.dispatchEvent(new Event('pointerdown'));
      lastOptions().onNeedReload?.();
      expect(reload).not.toHaveBeenCalled();
    });

    it('keeps the page where it is once the person has typed', () => {
      registerServiceWorker();
      window.dispatchEvent(new Event('keydown'));
      lastOptions().onNeedReload?.();
      expect(reload).not.toHaveBeenCalled();
    });

    it('keeps a chart address where it is', () => {
      vi.stubGlobal('location', { reload, pathname: '/song/autumn-leaves' });
      registerServiceWorker();
      lastOptions().onNeedReload?.();
      expect(reload).not.toHaveBeenCalled();
    });

    it('does not reload a second time straight after its own reload', () => {
      registerServiceWorker();
      lastOptions().onNeedReload?.();
      // The page that comes back from the reload: a fresh registration.
      _resetServiceWorkerRegistrationForTests();
      registerServiceWorker();
      lastOptions().onNeedReload?.();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('a reload that throws is swallowed', () => {
      reload.mockImplementation(() => {
        throw new Error('no');
      });
      registerServiceWorker();
      expect(() => lastOptions().onNeedReload?.()).not.toThrow();
    });

    it('records that a newer version is ready when the page is one the person has touched', () => {
      registerServiceWorker();
      window.dispatchEvent(new Event('pointerdown'));
      lastOptions().onNeedReload?.();
      expect(reload).not.toHaveBeenCalled();
      expect(isNewVersionReady()).toBe(true);
    });

    it('records nothing when the page reloads itself', () => {
      registerServiceWorker();
      lastOptions().onNeedReload?.();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(isNewVersionReady()).toBe(false);
    });

    it('records that a newer version is ready when storage throws, and nothing throws', () => {
      vi.stubGlobal('sessionStorage', {
        getItem: () => {
          throw new Error('storage refused');
        },
        setItem: () => {
          throw new Error('storage refused');
        },
      });
      registerServiceWorker();
      expect(() => lastOptions().onNeedReload?.()).not.toThrow();
      expect(reload).not.toHaveBeenCalled();
      expect(isNewVersionReady()).toBe(true);
    });
  });

  it('names the reason when the registration rejects', () => {
    registerServiceWorker();
    const error = new Error('Rejected');
    lastOptions().onRegisterError?.(error);
    expect(getServiceWorkerStatus()).toBe('unavailable');
    expect(reportHandledError).toHaveBeenCalledTimes(1);
    expect(reportHandledError.mock.calls[0][0]).toBe('Service worker unavailable: Rejected');
  });

  it('names a non-Error rejection by its string form', () => {
    registerServiceWorker();
    lastOptions().onRegisterError?.('SecurityError');
    expect(reportHandledError.mock.calls[0][0]).toBe('Service worker unavailable: SecurityError');
  });

  it('records "unavailable" without calling the plugin or reporting when navigator.serviceWorker is absent', () => {
    vi.stubGlobal('navigator', {});
    registerServiceWorker();
    expect(registerSW).not.toHaveBeenCalled();
    expect(getServiceWorkerStatus()).toBe('unavailable');
    expect(reportHandledError).not.toHaveBeenCalled();
  });

  it('a registerSW that throws is caught and reported, never rethrown', () => {
    registerSW.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() => registerServiceWorker()).not.toThrow();
    expect(getServiceWorkerStatus()).toBe('unavailable');
    expect(reportHandledError.mock.calls[0][0]).toBe('Service worker unavailable: boom');
  });

  it('reports once per page load however many times it fails or is called', () => {
    registerServiceWorker();
    registerServiceWorker();
    expect(registerSW).toHaveBeenCalledTimes(1);
    const options = lastOptions();
    options.onRegisterError?.(new Error('Rejected'));
    options.onRegisterError?.(new Error('Rejected again'));
    expect(reportHandledError).toHaveBeenCalledTimes(1);
  });

  it('tells subscribers when the outcome lands, and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeServiceWorkerStatus(listener);
    registerServiceWorker();
    lastOptions().onRegisterError?.(new Error('Rejected'));
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    _resetServiceWorkerRegistrationForTests();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
