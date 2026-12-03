// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';

const auth = vi.hoisted(() => ({ user: { uid: 'u1', email: 'owner@example.com' } as { uid: string; email?: string } | null, loading: false }));
vi.mock('./AuthContext', () => ({ useAuth: () => auth }));

vi.mock('@/e2e/seam', () => ({ IS_E2E: false }));

import { StorageProvider, useStorage } from './StorageContext';
import type { DriveConnection } from '@/storage/driveConnection';
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';

function fakeConnection(initial: ConnectionStatus, opts: { silentFails?: boolean } = {}): DriveConnection & { set: (s: ConnectionStatus) => void; setRemembered: (value: boolean | null) => void } {
  let status = initial;
  let flag: boolean | null = initial === 'connecting' || initial === 'connected';
  const listeners = new Set<(s: ConnectionStatus) => void>();
  const conn = {
    setRemembered: (value: boolean | null) => { flag = value; listeners.forEach((l) => l(status)); },
    status: () => status,
    remembered: () => flag,
    hasConnectedBefore: () => flag === true,
    connect: vi.fn(async () => { flag = true; status = 'connected'; listeners.forEach((l) => l(status)); }),
    restore: vi.fn(async () => {
      status = opts.silentFails ? 'error' : initial === 'disconnected' ? 'disconnected' : 'connected';
      listeners.forEach((l) => l(status));
      return status === 'connected';
    }),
    reset: vi.fn(() => {}),
    disconnect: vi.fn(async () => { flag = false; status = 'disconnected'; listeners.forEach((l) => l(status)); }),
    getToken: vi.fn(async () => 'tok'),
    subscribe: (l: (s: ConnectionStatus) => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    set: (s: ConnectionStatus) => { status = s; listeners.forEach((l) => l(s)); },
  };
  return conn;
}

describe('StorageProvider', () => {
  beforeEach(() => { auth.user = { uid: 'u1', email: 'owner@example.com' }; auth.loading = false; });
  it('starts disconnected with a null store and connects on demand', async () => {
    const conn = fakeConnection('disconnected');
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
    const { result } = renderHook(() => useStorage(), { wrapper });
    expect(result.current.status).toBe('disconnected');
    expect(result.current.store).toBeNull();
    await act(async () => { await result.current.connect(); });
    expect(result.current.status).toBe('connected');
    expect(result.current.store).not.toBeNull();
  });

  it('a page restored from the back-forward cache with the status stuck at connecting asks the server again (#1019)', async () => {
    const conn = fakeConnection('disconnected');
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
    renderHook(() => useStorage(), { wrapper });
    await act(async () => { await Promise.resolve(); });
    expect(conn.restore).toHaveBeenCalledTimes(1);
    const pageshow = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));

    // A normal pageshow, or a restored page whose status is settled, leaves the connection alone.
    await act(async () => { pageshow(false); });
    await act(async () => { pageshow(true); });
    expect(conn.restore).toHaveBeenCalledTimes(1);

    conn.set('connecting');
    await act(async () => { pageshow(true); });
    expect(conn.reset).toHaveBeenCalledTimes(2); // the mount's, then this one
    expect(conn.restore).toHaveBeenCalledTimes(2);
  });

  it('restores the signed-in user from the server', async () => {
    const conn = fakeConnection('connecting');
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
    const { result } = renderHook(() => useStorage(), { wrapper });
    await act(async () => { await Promise.resolve(); });
    expect(conn.restore).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('connected');
  });

  it('bumps version after mutate and clears the store on disconnect', async () => {
    const conn = fakeConnection('connected');
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
    const { result } = renderHook(() => useStorage(), { wrapper });
    const v0 = result.current.version;
    await act(async () => { await result.current.mutate(async () => 'ok'); });
    expect(result.current.version).toBe(v0 + 1);
    await act(async () => { await result.current.disconnect(); });
    expect(result.current.status).toBe('disconnected');
    expect(result.current.store).toBeNull();
  });

  it('#481: a failed silent reconnect reports reconnectNeeded, keeps remembered, and an explicit connect clears it', async () => {
    const conn = fakeConnection('connecting', { silentFails: true });
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
    const { result } = renderHook(() => useStorage(), { wrapper });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.status).toBe('error');
    expect(result.current.remembered).toBe(true);
    expect(result.current.reconnectNeeded).toBe(true);
    expect(result.current.store).toBeNull();
    await act(async () => { await result.current.connect(); });
    expect(result.current.reconnectNeeded).toBe(false);
    expect(result.current.store).not.toBeNull();
  });

  it('#481: an error on a never-connected device is not reconnectNeeded', () => {
    const conn = fakeConnection('disconnected');
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
    const { result } = renderHook(() => useStorage(), { wrapper });
    act(() => { conn.set('error'); });
    expect(result.current.status).toBe('error');
    expect(result.current.remembered).toBe(false);
    expect(result.current.reconnectNeeded).toBe(false);
  });
});

  it('waits for Firebase auth and uses a distinct connection for each account', async () => {
    auth.user = { uid: 'u1', email: 'owner@example.com' }; auth.loading = true;
    const first = fakeConnection('connected');
    const second = fakeConnection('connected');
    const factory = vi.fn((uid: string) => uid === 'u1' ? first : second);
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={factory}>{children}</StorageProvider>;
    const { result, rerender } = renderHook(() => useStorage(), { wrapper });
    expect(first.restore).not.toHaveBeenCalled();
    auth.loading = false;
    rerender();
    await act(async () => {});
    expect(first.restore).toHaveBeenCalledOnce();
    const oldStore = result.current.store;
    auth.user = { uid: 'u2', email: 'publisher@example.com' };
    rerender();
    await act(async () => {});
    expect(first.reset).toHaveBeenCalled();
    expect(second.restore).toHaveBeenCalledOnce();
    expect(result.current.store).not.toBe(oldStore);
    auth.user = null;
    rerender();
    expect(second.reset).toHaveBeenCalled();
    expect(result.current.store).toBeNull();
    expect(result.current.status).toBe('disconnected');
    expect(first.disconnect).not.toHaveBeenCalled();
    expect(second.disconnect).not.toHaveBeenCalled();
  });

 it('restores an existing grant for any account and allows disconnect', async () => {
    auth.user = { uid: 'other', email: 'other@example.com' };
    const conn = fakeConnection('connecting');
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
    const { result } = renderHook(() => useStorage(), { wrapper });
    await act(async () => {});
    expect(conn.restore).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('connected');
    expect(result.current.store).not.toBeNull();
    await act(async () => { await result.current.disconnect(); });
    expect(conn.disconnect).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('disconnected');
    expect(result.current.store).toBeNull();
  });

 // The Drive allowlist is gone: connect reaches the connection for whoever is signed in.
 it('connect reaches the connection for any signed-in account with no grant', async () => {
    auth.user = { uid: 'other', email: 'other@example.com' };
    const conn = fakeConnection('disconnected');
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
    const { result } = renderHook(() => useStorage(), { wrapper });
    await act(async () => {});
    expect(conn.restore).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('disconnected');
    expect(result.current.remembered).toBe(false);
    expect(result.current.store).toBeNull();
    await act(async () => { await result.current.connect('/settings'); });
    expect(conn.connect).toHaveBeenCalledOnce();
    expect(conn.connect).toHaveBeenCalledWith('/settings');
    expect(result.current.status).toBe('connected');
    expect(result.current.store).not.toBeNull();
  });

 it('connect reaches the connection for an account with no email (some Apple sign-ins)', async () => {
    auth.user = { uid: 'apple-no-email' };
    const conn = fakeConnection('disconnected');
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
    const { result } = renderHook(() => useStorage(), { wrapper });
    await act(async () => {});
    await act(async () => { await result.current.connect(); });
    expect(conn.connect).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('connected');
  });

 it('signed out there is no connection, and connect does nothing', async () => {
    auth.user = null;
    const factory = vi.fn(() => fakeConnection('disconnected'));
    const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={factory}>{children}</StorageProvider>;
    const { result } = renderHook(() => useStorage(), { wrapper });
    await act(async () => { await result.current.connect(); });
    expect(factory).not.toHaveBeenCalled();
    expect(result.current.status).toBe('disconnected');
    expect(result.current.reconnectNeeded).toBe(false);
    expect(result.current.store).toBeNull();
  });

it('observes remembered changes even when status stays unchanged', () => {
  auth.user = { uid: 'u1', email: 'owner@example.com' }; auth.loading = false;
  const conn = fakeConnection('disconnected');
  const wrapper = ({ children }: { children: ReactNode }) => <StorageProvider connectionFactory={() => conn}>{children}</StorageProvider>;
  const { result } = renderHook(() => useStorage(), { wrapper });
  act(() => conn.set('error'));
  expect(result.current.reconnectNeeded).toBe(false);
  act(() => conn.setRemembered(null));
  expect(result.current.status).toBe('error');
  expect(result.current.remembered).toBeNull();
  expect(result.current.reconnectNeeded).toBe(false);
  act(() => conn.setRemembered(false));
  expect(result.current.reconnectNeeded).toBe(false);
});
