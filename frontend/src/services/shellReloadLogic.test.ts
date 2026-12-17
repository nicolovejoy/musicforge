import { describe, it, expect } from 'vitest';
import { SHELL_RELOAD_GAP_MS, SHELL_RELOAD_WINDOW_MS, shouldReloadForNewShell } from './shellReloadLogic';

const fresh = { interacted: false, msSinceLoad: 3000, pathname: '/', msSinceLastReload: null };

describe('shouldReloadForNewShell', () => {
  it('reloads a page that just loaded and was not touched', () => {
    expect(shouldReloadForNewShell(fresh)).toBe(true);
    expect(shouldReloadForNewShell({ ...fresh, pathname: '/setlists' })).toBe(true);
  });

  it('never reloads once the person has tapped or typed', () => {
    expect(shouldReloadForNewShell({ ...fresh, interacted: true })).toBe(false);
  });

  it('never reloads a page that has been open past the window', () => {
    expect(shouldReloadForNewShell({ ...fresh, msSinceLoad: SHELL_RELOAD_WINDOW_MS })).toBe(true);
    expect(shouldReloadForNewShell({ ...fresh, msSinceLoad: SHELL_RELOAD_WINDOW_MS + 1 })).toBe(false);
  });

  it('never reloads a chart address', () => {
    expect(shouldReloadForNewShell({ ...fresh, pathname: '/song/autumn-leaves' })).toBe(false);
  });

  it('does not reload again soon after its own reload', () => {
    expect(shouldReloadForNewShell({ ...fresh, msSinceLastReload: SHELL_RELOAD_GAP_MS - 1 })).toBe(false);
    expect(shouldReloadForNewShell({ ...fresh, msSinceLastReload: SHELL_RELOAD_GAP_MS })).toBe(true);
  });

  it('treats a clock that ran backwards as a recent reload', () => {
    expect(shouldReloadForNewShell({ ...fresh, msSinceLastReload: -5 })).toBe(false);
  });
});
