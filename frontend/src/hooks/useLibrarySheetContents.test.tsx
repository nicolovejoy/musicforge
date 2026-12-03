// @vitest-environment happy-dom
//
// The Settings row "Library and storage" names the sheet's blocks from this
// hook. Device library Phase 3, Task 1: "Library updates" is named only with
// Google Drive connected, so the row never promises a block the sheet leaves
// out for a person with no Drive.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import type { ReactNode } from 'react';
import { RenderSwitchContext } from '@/contexts/RenderSwitchContext';

const h = vi.hoisted(() => ({
  user: { uid: 'u1', email: 'someone@example.com' } as { uid: string; email: string | null } | null,
  storage: {
    store: null as unknown,
    status: 'disconnected' as string,
    remembered: false as boolean | null,
    hasConnectedBefore: false,
  },
}));

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => h.storage }));

import { useLibrarySheetContents } from './useLibrarySheetContents';

const onSwitch = (value: boolean) => ({ children }: { children: ReactNode }) => (
  <RenderSwitchContext.Provider value={value}>{children}</RenderSwitchContext.Provider>
);

const contents = (switchOn = true) => renderHook(() => useLibrarySheetContents(), { wrapper: onSwitch(switchOn) }).result.current;

beforeEach(() => {
  h.user = { uid: 'u1', email: 'someone@example.com' };
  Object.assign(h.storage, { store: null, status: 'disconnected', remembered: false, hasConnectedBefore: false });
});

afterEach(cleanup);

describe('useLibrarySheetContents', () => {
  it('signed in, on the switch, no Drive: the Drive block, and no Library updates', () => {
    expect(contents()).toEqual({ drive: true, updates: false });
  });

  it('no Library updates while a first connect is in flight or after it failed', () => {
    h.storage.status = 'connecting';
    expect(contents().updates).toBe(false);
    h.storage.status = 'error';
    expect(contents().updates).toBe(false);
  });

  it('signed in, on the switch, Drive connected: both blocks', () => {
    Object.assign(h.storage, { store: {}, status: 'connected', remembered: true, hasConnectedBefore: true });
    expect(contents()).toEqual({ drive: true, updates: true });
  });

  it('Drive connected off the switch: no Library updates', () => {
    Object.assign(h.storage, { store: {}, status: 'connected', remembered: true, hasConnectedBefore: true });
    expect(contents(false).updates).toBe(false);
  });

  it('signed out: neither block', () => {
    h.user = null;
    expect(contents()).toEqual({ drive: false, updates: false });
  });
});
