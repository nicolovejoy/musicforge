/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { IS_E2E } from '@/e2e/seam';
import { createDriveConnection, createDriveOAuthApi, type DriveConnection } from '@/storage/driveConnection';
import { createDriveClient } from '@/storage/driveClient';
import { createDriveChartStore } from '@/storage/driveChartStore';
import { InMemoryChartStore, type ChartStore } from '@/storage/chartStore';
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';
import { reconnectNeeded as reconnectNeededLogic } from '@/storage/driveReconnectLogic';
import type { StoredChart, StoredDraft } from '@/storage/driveTypes';
import { useAuth } from './AuthContext';

export interface DraftStorageSnapshot {
  ownerId: string | null;
  status: ConnectionStatus;
  remembered: boolean | null;
  hasConnectedBefore: boolean;
  store: ChartStore | null;
}

export interface StorageContextType {
  status: ConnectionStatus;
  store: ChartStore | null;
  version: number;
  connect: (returnTo?: string) => Promise<void>;
  disconnect: (returnTo?: string) => Promise<void>;
  mutate: <T>(fn: (store: ChartStore) => Promise<T>) => Promise<T>;
  error: string | null;
  /** null means the server has not determined whether a grant exists. */
  remembered: boolean | null;
  hasConnectedBefore: boolean;
  prepareDraftStorage: () => Promise<DraftStorageSnapshot>;
  restore: () => Promise<boolean>;
  /** Drive access needs recovery after a failed token request. */
  reconnectNeeded: boolean;
}

const StorageContext = createContext<StorageContextType | null>(null);

const E2E_SEED_KEY = 'e2e-drive-seed';

interface E2eSeed { charts?: StoredChart[]; drafts?: StoredDraft[]; reconnectNeeded?: boolean; disconnected?: boolean; connectFails?: boolean }

function e2eSeed(): E2eSeed | null {
  try {
    const raw = localStorage.getItem(E2E_SEED_KEY);
    return raw ? (JSON.parse(raw) as E2eSeed) : null;
  } catch { return null; }
}

export function StorageProvider({
  children,
  connectionFactory = (uid: string) => createDriveConnection(createDriveOAuthApi(uid), undefined, undefined, { uid }),
}: { children: ReactNode; connectionFactory?: (uid: string) => DriveConnection }) {
  const { user, loading: authLoading } = useAuth();
  const uid = user?.uid;
  // e2e: an in-memory store, connected only when a seed is present, so specs
  // that never mention Drive see exactly today's app.
  const e2e = useMemo(() => (IS_E2E ? e2eSeed() : null), []);
  const [factory] = useState(() => connectionFactory);
  const conn = useMemo(() => e2e || !uid ? null : factory(uid), [e2e, uid, factory]);

  // e2e: `reconnectNeeded: true` in the seed boots into the #481 state (a
  // remembered connection whose silent refresh failed); connect() flips it.
  // `disconnected: true` boots with no Drive at all (#1019: Upload a PDF connects it first); connect() flips it too.
  // `connectFails: true` makes connect() reject, as a connect that cannot reach Google does.
  const [e2eStatus, setStatus] = useState<ConnectionStatus>(() => e2e?.reconnectNeeded ? 'error' : e2e?.disconnected ? 'disconnected' : 'connected');
  const getSnapshot = useMemo(() => {
    let snapshot = { status: conn?.status() ?? 'disconnected', remembered: conn ? conn.remembered() : false, hasConnectedBefore: conn?.hasConnectedBefore() ?? false };
    return () => {
      const status = conn?.status() ?? 'disconnected';
      const remembered = conn ? conn.remembered() : false;
      const hasConnectedBefore = conn?.hasConnectedBefore() ?? false;
      if (snapshot.status !== status || snapshot.remembered !== remembered || snapshot.hasConnectedBefore !== hasConnectedBefore) snapshot = { status, remembered, hasConnectedBefore };
      return snapshot;
    };
  }, [conn]);
  const live = useSyncExternalStore(
    useCallback((notify) => conn?.subscribe(notify) ?? (() => {}), [conn]),
    getSnapshot,
  );
  const status = e2e ? e2eStatus : live.status;
  const remembered = e2e ? status !== 'disconnected' : live.remembered;
  const hasConnectedBefore = e2e ? remembered === true : live.hasConnectedBefore;
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const store = useMemo<ChartStore | null>(() => {
    if (e2e) return status === 'connected' ? new InMemoryChartStore(e2e) : null;
    if (status !== 'connected' || !conn || conn.status() !== 'connected') return null;
    return createDriveChartStore(createDriveClient(conn.getToken));
  }, [e2e, status, conn]);

  useEffect(() => {
    if (!conn || authLoading) return;
    conn.reset();
    if (uid) void conn.restore();
    return () => conn.reset();
  }, [authLoading, uid, conn]);

  // Back from Google's page, Safari can restore this page from the back-forward cache as `connect()` left it, the
  // status stuck at 'connecting' and nothing to move it. Ask the server again, so the status is true.
  useEffect(() => {
    if (!conn) return;
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted || conn.status() !== 'connecting') return;
      conn.reset();
      void conn.restore();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [conn]);

  const connect = useCallback(async (returnTo?: string) => {
    setError(null);
    if (e2e) {
      if (e2e.connectFails) throw new Error('e2e: Drive connect failed');
      setStatus('connected');
      return;
    }
    // Any signed-in account may connect. Signed out there is no connection
    // (`conn` is null), so this does nothing.
    try { await conn?.connect(returnTo); }
    catch (e) { setError('Could not connect to Google Drive. Try again.'); throw e; }
  }, [e2e, conn]);

  const restore = useCallback(async () => {
    if (e2e) return e2eStatus === 'connected';
    return await conn?.restore() ?? false;
  }, [e2e, e2eStatus, conn]);

  const disconnect = useCallback(async () => {
    setError(null);
    if (e2e) { setStatus('disconnected'); return; }
    await conn?.disconnect();
  }, [e2e, conn]);

  const mutate = useCallback(async <T,>(fn: (s: ChartStore) => Promise<T>): Promise<T> => {
    if (!store) throw new Error('Storage is not connected');
    const result = await fn(store);
    setVersion((v) => v + 1);
    return result;
  }, [store]);

  // Read the connection directly after awaiting restore, rather than waiting for
  // React to rerender a store into a stale creation callback.
  const currentOwner = useRef(uid);
  useLayoutEffect(() => { currentOwner.current = uid; return () => { currentOwner.current = undefined; }; }, [uid]);
  const prepareDraftStorage = useCallback(async (): Promise<DraftStorageSnapshot> => {
    if (!uid || authLoading || currentOwner.current !== uid) throw new Error('Sign in to create a draft.');
    if (e2e) return { ownerId: uid, status, remembered, hasConnectedBefore, store };
    if (!conn) throw new Error('Storage is unavailable. Try again.');
    const restored = await conn.restore();
    if (currentOwner.current !== uid) throw new Error('Your account changed. Try New Draft again.');
    const nextStatus = conn.status();
    return {
      ownerId: uid, status: nextStatus, remembered: conn.remembered(),
      hasConnectedBefore: conn.hasConnectedBefore(),
      store: restored && nextStatus === 'connected' ? createDriveChartStore(createDriveClient(conn.getToken)) : null,
    };
  }, [uid, authLoading, e2e, conn, status, remembered, hasConnectedBefore, store]);

  const reconnectNeeded = reconnectNeededLogic(status, remembered, hasConnectedBefore);
  const value = useMemo(
    () => ({ status, store, version, connect, disconnect, restore, mutate, error, remembered, hasConnectedBefore, prepareDraftStorage, reconnectNeeded }),
    [status, store, version, connect, disconnect, restore, mutate, error, remembered, hasConnectedBefore, prepareDraftStorage, reconnectNeeded],
  );
  return <StorageContext.Provider value={value}>{children}</StorageContext.Provider>;
}

/** Like `useStorage`, but null outside a StorageProvider, for a component that only sometimes needs Drive. */
export function useOptionalStorage(): StorageContextType | null {
  return useContext(StorageContext);
}

export function useStorage(): StorageContextType {
  const ctx = useContext(StorageContext);
  if (!ctx) throw new Error('useStorage must be used within a StorageProvider');
  return ctx;
}
