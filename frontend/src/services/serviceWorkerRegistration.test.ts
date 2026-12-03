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

  it('keeps an open tab where it is when a new deploy takes over (no reload)', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    registerServiceWorker();
    const options = lastOptions();
    // autoUpdate's default for this hook is window.location.reload(); the
    // plugin's injected script never reloaded, so the hook is a no-op.
    expect(options.onNeedReload).toBeTypeOf('function');
    options.onNeedReload?.();
    expect(reload).not.toHaveBeenCalled();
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
