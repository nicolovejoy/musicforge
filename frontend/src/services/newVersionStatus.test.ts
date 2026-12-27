import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isNewVersionReady,
  markNewVersionReady,
  subscribeNewVersionReady,
  _resetNewVersionReadyForTests,
} from './newVersionStatus';

describe('newVersionStatus', () => {
  beforeEach(() => {
    _resetNewVersionReadyForTests();
  });

  it('is false at load', () => {
    expect(isNewVersionReady()).toBe(false);
  });

  it('is true once marked', () => {
    markNewVersionReady();
    expect(isNewVersionReady()).toBe(true);
  });

  it('calls each subscriber once when marked', () => {
    const a = vi.fn();
    const b = vi.fn();
    subscribeNewVersionReady(a);
    subscribeNewVersionReady(b);
    markNewVersionReady();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('a second mark does nothing and calls nobody', () => {
    markNewVersionReady();
    const listener = vi.fn();
    subscribeNewVersionReady(listener);
    markNewVersionReady();
    expect(listener).not.toHaveBeenCalled();
    expect(isNewVersionReady()).toBe(true);
  });

  it('subscribe returns an unsubscribe that stops the calls', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeNewVersionReady(listener);
    unsubscribe();
    markNewVersionReady();
    expect(listener).not.toHaveBeenCalled();
  });

  it('the reset returns it to false and forgets subscribers', () => {
    const listener = vi.fn();
    subscribeNewVersionReady(listener);
    markNewVersionReady();
    listener.mockClear();
    _resetNewVersionReadyForTests();
    expect(isNewVersionReady()).toBe(false);
    markNewVersionReady();
    expect(listener).not.toHaveBeenCalled();
  });
});
