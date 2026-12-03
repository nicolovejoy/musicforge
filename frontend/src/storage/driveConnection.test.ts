// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createDriveConnection, createDriveOAuthApi, DriveOAuthApiError, type DriveOAuthApi } from './driveConnection';

const auth = vi.hoisted(() => ({ currentUser: null as null | { uid: string; getIdToken: () => Promise<string> } }));
vi.mock('@/firebase', () => ({ auth }));

function setup(uid?: string) {
  const api: DriveOAuthApi = {
    start: vi.fn(async () => ({ authorizationUrl: 'https://accounts.google.com/consent' })),
    token: vi.fn(async () => ({ access_token: 'access', expires_in: 3600 })),
    disconnect: vi.fn(async () => {}),
  };
  const navigate = vi.fn();
  return { api, navigate, conn: createDriveConnection(api, navigate, undefined, uid ? { uid } : undefined) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
afterEach(() => { vi.useRealTimers(); localStorage.clear(); sessionStorage.clear(); });
describe('server-backed Drive connection', () => {
  it('removes GIS credentials and ignores the old connected flag', () => {
    localStorage.setItem('mf.drive.connected', '1');
    sessionStorage.setItem('mf.drive.token', 'old-secret');
    const { conn } = setup();
    expect(conn.status()).toBe('disconnected');
    expect(conn.remembered()).toBeNull();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
  it('works when browser storage access is blocked', () => {
    const getter = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => setup()).not.toThrow();
    getter.mockRestore();
  });
  it('navigates to consent only on explicit connect', async () => {
    const { conn, navigate, api } = setup();
    await conn.restore();
    expect(navigate).not.toHaveBeenCalled();
    await conn.connect('/browse?view=mine#charts');
    expect(api.start).toHaveBeenCalledWith('/browse?view=mine#charts');
    expect(navigate).toHaveBeenCalledWith('https://accounts.google.com/consent');
  });
  it('restores on a new instance without browser storage and caches only in memory', async () => {
    const { conn, api } = setup();
    expect(await conn.restore()).toBe(true);
    expect(await conn.getToken()).toBe('access');
    expect(api.token).toHaveBeenCalledOnce();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    await createDriveConnection(api, vi.fn()).restore();
    expect(api.token).toHaveBeenCalledTimes(2);
  });
  it('refreshes with expiry skew and on forced retry', async () => {
    vi.useFakeTimers();
    const { conn, api } = setup();
    await conn.getToken();
    vi.advanceTimersByTime(3540_000);
    await conn.getToken();
    await conn.getToken({ forceRefresh: true });
    expect(api.token).toHaveBeenCalledTimes(3);
  });
  it('coalesces concurrent refresh requests', async () => {
    const { conn, api } = setup();
    await Promise.all([conn.getToken(), conn.getToken(), conn.restore()]);
    expect(api.token).toHaveBeenCalledOnce();
  });
  it.each([404, 401])('forgets missing/revoked grants (%s)', async (status) => {
    const { conn, api } = setup();
    await conn.restore();
    vi.mocked(api.token).mockRejectedValue(new DriveOAuthApiError(status, 'drive_not_connected'));
    await expect(conn.getToken({ forceRefresh: true })).rejects.toThrow();
    expect(conn.status()).toBe('disconnected');
    expect(conn.remembered()).toBe(false);
  });
  it('retains a known grant when the token route is not deployed', async () => {
    const { conn, api } = setup();
    await conn.restore();
    vi.mocked(api.token).mockRejectedValue(new DriveOAuthApiError(404));
    await expect(conn.getToken({ forceRefresh: true })).rejects.toThrow();
    expect(conn.status()).toBe('error');
    expect(conn.remembered()).toBe(true);
  });
  it.each([new DriveOAuthApiError(502), new TypeError('offline'), new DriveOAuthApiError(500), new DriveOAuthApiError(404)])('keeps server authority unknown after failed probes: %s', async (error) => {
    const { conn, api } = setup();
    vi.mocked(api.token).mockRejectedValue(error);
    expect(await conn.restore()).toBe(false);
    expect(api.token).toHaveBeenCalledTimes(2);
    expect(conn.status()).toBe('error');
    expect(conn.remembered()).toBeNull();
  });
  it('maps an unconfigured OAuth backend to unconfigured without treating the grant as absent', async () => {
    const { conn, api } = setup();
    vi.mocked(api.token).mockRejectedValue(new DriveOAuthApiError(503, 'oauth_not_configured'));
    expect(await conn.restore()).toBe(false);
    expect(api.token).toHaveBeenCalledOnce();
    expect(conn.status()).toBe('unconfigured');
    expect(conn.remembered()).toBeNull();
  });
  it('retries a transient probe and restores successfully', async () => {
    const { conn, api } = setup();
    vi.mocked(api.token).mockRejectedValueOnce(new TypeError('offline'));
    expect(await conn.restore()).toBe(true);
    expect(api.token).toHaveBeenCalledTimes(2);
    expect(conn.status()).toBe('connected');
  });
  it('only treats an explicit absent grant as false on the first probe', async () => {
    const { conn, api } = setup();
    vi.mocked(api.token).mockRejectedValue(new DriveOAuthApiError(404, 'drive_not_connected'));
    await conn.restore();
    expect(conn.remembered()).toBe(false);
    expect(api.token).toHaveBeenCalledOnce();
  });
  it('does not retry after sign-out during backoff', async () => {
    vi.useFakeTimers();
    const { conn, api } = setup();
    vi.mocked(api.token).mockRejectedValue(new TypeError('offline'));
    const restore = conn.restore();
    await vi.advanceTimersByTimeAsync(1);
    conn.reset();
    await vi.runAllTimersAsync();
    expect(await restore).toBe(false);
    expect(api.token).toHaveBeenCalledOnce();
  });
  it.each([true, false])('ignores stale restore success/failure after reset (%s)', async (success) => {
    const { conn, api } = setup();
    const pending = deferred<{ access_token: string; expires_in: number }>();
    vi.mocked(api.token).mockReturnValueOnce(pending.promise);
    const old = conn.restore();
    conn.reset();
    if (success) pending.resolve({ access_token: 'old-user', expires_in: 3600 });
    else pending.reject(new DriveOAuthApiError(404, 'drive_not_connected'));
    expect(await old).toBe(false);
    expect(conn.status()).toBe('disconnected');
    expect(conn.remembered()).toBeNull();
    await conn.restore();
    expect(await conn.getToken()).toBe('access');
  });
  it('ignores a pending connect redirect after sign-out', async () => {
    const { conn, api, navigate } = setup();
    const pending = deferred<{ authorizationUrl: string }>();
    vi.mocked(api.start).mockReturnValue(pending.promise);
    const old = conn.connect();
    conn.reset();
    pending.resolve({ authorizationUrl: 'https://accounts.google.com' });
    await old;
    expect(navigate).not.toHaveBeenCalled();
  });
  it('keeps connected status while disconnect is pending and restores it on failure', async () => {
    const { conn, api } = setup();
    await conn.restore();
    const pending = deferred<void>();
    vi.mocked(api.disconnect).mockReturnValueOnce(pending.promise);
    const disconnect = conn.disconnect();
    expect(conn.status()).toBe('connected');
    pending.reject(new Error('offline'));
    await expect(disconnect).rejects.toThrow('offline');
    expect(conn.status()).toBe('connected');
    expect(await conn.getToken()).toBe('access');
  });
  it('waits for revocation and allows retry on failure', async () => {
    const { conn, api } = setup('uid-a');
    await conn.restore();
    vi.mocked(api.disconnect).mockRejectedValueOnce(new Error('offline'));
    await expect(conn.disconnect()).rejects.toThrow('offline');
    expect(conn.status()).toBe('connected');
    expect(await conn.getToken()).toBe('access');
    expect(api.token).toHaveBeenCalledOnce();
    expect(conn.remembered()).toBe(true);
    expect(conn.hasConnectedBefore()).toBe(true);
    await conn.disconnect();
    expect(conn.status()).toBe('disconnected');
    expect(conn.remembered()).toBe(false);
    expect(conn.hasConnectedBefore()).toBe(false);
    const requests = vi.mocked(api.token).mock.calls.length;
    await expect(conn.getToken()).rejects.toThrow('disconnected');
    expect(api.token).toHaveBeenCalledTimes(requests);
  });
  it('does not let a stale disconnect completion overwrite a newer generation', async () => {
    const { conn, api } = setup();
    const pending = deferred<void>();
    vi.mocked(api.disconnect).mockReturnValue(pending.promise);
    const old = conn.disconnect();
    conn.reset();
    await conn.connect();
    pending.resolve();
    await old;
    expect(conn.status()).toBe('connecting');
  });

  it('does not let restore or getToken resurrect access while disconnect is pending', async () => {
    const { conn, api } = setup('uid-a');
    await conn.restore();
    const pending = deferred<void>();
    vi.mocked(api.disconnect).mockReturnValueOnce(pending.promise);
    const disconnect = conn.disconnect();
    expect(await conn.restore()).toBe(false);
    await expect(conn.getToken()).rejects.toThrow('disconnected');
    expect(api.token).toHaveBeenCalledOnce();
    expect(conn.status()).toBe('connected');
    pending.resolve();
    await disconnect;
    expect(conn.status()).toBe('disconnected');
    expect(conn.hasConnectedBefore()).toBe(false);
  });

  it('persists a UID-scoped has-ever-connected hint only after the server confirms a token', async () => {
    const { conn } = setup('uid-a');
    expect(conn.hasConnectedBefore()).toBe(false);
    await conn.restore();
    expect(conn.hasConnectedBefore()).toBe(true);
    expect(localStorage.getItem('mf.drive.has-ever-connected.uid-a')).toBe('1');

    const { conn: sameUser } = setup('uid-a');
    const { conn: otherUser } = setup('uid-b');
    expect(sameUser.hasConnectedBefore()).toBe(true);
    expect(otherUser.hasConnectedBefore()).toBe(false);
  });

  it('clears the hint only when the server confirms no grant or disconnect succeeds', async () => {
    const { conn, api } = setup('uid-a');
    await conn.restore();
    vi.mocked(api.token).mockRejectedValue(new DriveOAuthApiError(404, 'drive_not_connected'));
    await expect(conn.getToken({ forceRefresh: true })).rejects.toThrow();
    expect(conn.hasConnectedBefore()).toBe(false);
    expect(localStorage.getItem('mf.drive.has-ever-connected.uid-a')).toBeNull();

    vi.mocked(api.token).mockResolvedValue({ access_token: 'new-access', expires_in: 3600 });
    await conn.restore();
    await conn.disconnect();
    expect(conn.hasConnectedBefore()).toBe(false);
  });

  it('never clears a prior connection hint when the server is unreachable', async () => {
    const { conn, api } = setup('uid-a');
    await conn.restore();
    vi.mocked(api.token).mockRejectedValue(new TypeError('offline'));
    await expect(conn.getToken({ forceRefresh: true })).rejects.toThrow();
    expect(conn.status()).toBe('error');
    expect(conn.remembered()).toBe(true);
    expect(conn.hasConnectedBefore()).toBe(true);
    expect(localStorage.getItem('mf.drive.has-ever-connected.uid-a')).toBe('1');
  });

  it('retains the hint across a reset, so a replacement server probe can still use it', async () => {
    const { conn } = setup('uid-a');
    await conn.restore();
    conn.reset();
    expect(conn.remembered()).toBeNull();
    expect(conn.hasConnectedBefore()).toBe(true);
  });

  it('does not re-probe or notify when restore already holds a usable token', async () => {
    const { conn, api } = setup('uid-a');
    await conn.restore();
    const listener = vi.fn();
    conn.subscribe(listener);
    expect(await conn.restore()).toBe(true);
    expect(api.token).toHaveBeenCalledOnce();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('authenticated OAuth API transport', () => {
  it('uses the same-origin proxy, bearer auth and first-party cookies', async () => {
    auth.currentUser = { uid: 'u1', getIdToken: async () => 'firebase-token' };
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ access_token: 'a', expires_in: 3600 })));
    await createDriveOAuthApi('u1').token();
    expect(fetcher).toHaveBeenCalledWith('/api/v2/drive/oauth/token', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', headers: expect.objectContaining({ Authorization: 'Bearer firebase-token' }),
    }));
    fetcher.mockRestore();
  });
  it('does not send a stale operation under a new Firebase account', async () => {
    const pending = deferred<string>();
    auth.currentUser = { uid: 'u1', getIdToken: () => pending.promise };
    const fetcher = vi.spyOn(globalThis, 'fetch');
    const request = createDriveOAuthApi('u1').disconnect();
    await vi.waitFor(() => expect(auth.currentUser?.uid).toBe('u1'));
    auth.currentUser = { uid: 'u2', getIdToken: async () => 'other-token' };
    pending.resolve('old-token');
    await expect(request).rejects.toThrow('disconnected');
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockRestore();
  });
});

 it.each([null, { uid: 'other', getIdToken: async () => 'token' }])('settles restore when Firebase user is absent or mismatched (%s)', async (user) => {
    auth.currentUser = user;
    const conn = createDriveConnection(createDriveOAuthApi('u1'), vi.fn());
    expect(await conn.restore()).toBe(false);
    expect(conn.status()).toBe('disconnected');
  });
