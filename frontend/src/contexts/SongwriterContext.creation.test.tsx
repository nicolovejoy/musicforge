// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createDriveConnection, DriveOAuthApiError, type DriveOAuthApi } from '@/storage/driveConnection';
import { HAS_CONNECTED_HINT_PREFIX } from '@/storage/driveConnectionLogic';

const auth = vi.hoisted(() => ({ user: { uid: 'u1', email: 'nobody@example.com' } as { uid: string; email: string } | null, loading: false }));
vi.mock('./AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/e2e/seam', () => ({ IS_E2E: false }));
const fs = vi.hoisted(() => ({
  subscribeToDrafts: vi.fn((_uid: string, cb: (drafts: unknown[]) => void) => { cb([]); return () => {}; }),
  createDraft: vi.fn(async () => 'fs-new'), updateDraftContent: vi.fn(), deleteDraft: vi.fn(),
}));
vi.mock('@/services/songwriterFirestoreService', () => fs);
const drive = vi.hoisted(() => ({
  listDrafts: vi.fn(async () => []),
  createDraft: vi.fn(async () => ({ id: 'drive-new', title: 'New', content: '', catalogStatus: 'draft', createdAt: '', updatedAt: '' })),
}));
vi.mock('@/storage/driveChartStore', () => ({ createDriveChartStore: () => drive }));

import { StorageProvider, useStorage } from './StorageContext';
import { SongwriterProvider, useSongwriter } from './SongwriterContext';

function setup(api: DriveOAuthApi) {
  const factory = (uid: string) => createDriveConnection(api, vi.fn(), undefined, { uid });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StorageProvider connectionFactory={factory}><SongwriterProvider>{children}</SongwriterProvider></StorageProvider>
  );
  return renderHook(() => ({ songwriter: useSongwriter(), storage: useStorage() }), { wrapper });
}

beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear();
  auth.user = { uid: 'u1', email: 'nobody@example.com' };
});
afterEach(cleanup);

describe('creation chooses once from the settled provider snapshot', () => {
  it.each([
    ['network', new TypeError('Failed to fetch')],
    ['bare 404', new DriveOAuthApiError(404)],
    ['502', new DriveOAuthApiError(502)],
    ['unconfigured', new DriveOAuthApiError(503, 'oauth_not_configured')],
  ])('never-connected user + %s still creates an ordinary Firestore draft', async (_name, error) => {
    const api = { token: vi.fn().mockRejectedValue(error), start: vi.fn(), disconnect: vi.fn() };
    const { result } = setup(api);
    let id = '';
    await act(async () => { id = await result.current.songwriter.createDraft('Title: New'); });
    expect(id).toBe('fs-new');
    expect(fs.createDraft).toHaveBeenCalledWith('u1', 'Title: New');
    expect(drive.createDraft).not.toHaveBeenCalled();
    expect(result.current.storage.reconnectNeeded).toBe(false);
    expect(api.start).not.toHaveBeenCalled();
  });

  it('known grant + failed refresh refuses both destinations', async () => {
    const api = { token: vi.fn().mockResolvedValue({ access_token: 'short', expires_in: 1 }), start: vi.fn(), disconnect: vi.fn() };
    const { result } = setup(api);
    await waitFor(() => expect(result.current.storage.remembered).toBe(true));
    api.token.mockRejectedValue(new DriveOAuthApiError(502));
    await act(async () => {
      await expect(result.current.songwriter.createDraft('Title: New')).rejects.toThrow(/Can't reach Google Drive/);
    });
    expect(fs.createDraft).not.toHaveBeenCalled();
    expect(drive.createDraft).not.toHaveBeenCalled();
  });

  it('a historical hint blocks an unknown grant after reloading during an outage', async () => {
    localStorage.setItem(`${HAS_CONNECTED_HINT_PREFIX}u1`, '1');
    const api = { token: vi.fn().mockRejectedValue(new DriveOAuthApiError(404)), start: vi.fn(), disconnect: vi.fn() };
    const { result } = setup(api);
    await act(async () => {
      await expect(result.current.songwriter.createDraft('Title: New')).rejects.toThrow(/Can't reach Google Drive/);
    });
    expect(result.current.storage.remembered).toBeNull();
    expect(result.current.storage.hasConnectedBefore).toBe(true);
    expect(fs.createDraft).not.toHaveBeenCalled();
    expect(drive.createDraft).not.toHaveBeenCalled();
  });

  it('another account’s historical hint does not block a never-connected user', async () => {
    localStorage.setItem(`${HAS_CONNECTED_HINT_PREFIX}someone-else`, '1');
    const api = { token: vi.fn().mockRejectedValue(new DriveOAuthApiError(502)), start: vi.fn(), disconnect: vi.fn() };
    const { result } = setup(api);
    await act(async () => { expect(await result.current.songwriter.createDraft('Title: New')).toBe('fs-new'); });
    expect(result.current.storage.hasConnectedBefore).toBe(false);
    expect(fs.createDraft).toHaveBeenCalledWith('u1', 'Title: New');
    expect(drive.createDraft).not.toHaveBeenCalled();
  });

  it('retries a replaced credential without interpreting it as a missing grant', async () => {
    const api = { token: vi.fn().mockResolvedValue({ access_token: 'expired', expires_in: 1 }), start: vi.fn(), disconnect: vi.fn() };
    const { result } = setup(api);
    await waitFor(() => expect(result.current.storage.remembered).toBe(true));
    api.token.mockRejectedValueOnce(new DriveOAuthApiError(503, 'credential_replaced'))
      .mockResolvedValueOnce({ access_token: 'replacement', expires_in: 3600 });
    await act(async () => { expect(await result.current.songwriter.createDraft('Title: New')).toBe('drive-new'); });
    expect(drive.createDraft).toHaveBeenCalledTimes(1);
    expect(fs.createDraft).not.toHaveBeenCalled();
  });

  it('successful action retry uses the new Drive store even from the old render callback', async () => {
    const api = { token: vi.fn().mockRejectedValue(new DriveOAuthApiError(404)), start: vi.fn(), disconnect: vi.fn() };
    const { result } = setup(api);
    await waitFor(() => expect(result.current.storage.status).toBe('error'));
    const createFromErrorRender = result.current.songwriter.createDraft;
    api.token.mockResolvedValue({ access_token: 'good', expires_in: 3600 });
    await act(async () => { expect(await createFromErrorRender('Title: New')).toBe('drive-new'); });
    expect(drive.createDraft).toHaveBeenCalledTimes(1);
    expect(fs.createDraft).not.toHaveBeenCalled();
  });

  it('Drive write failure never falls back to Firestore', async () => {
    const api = { token: vi.fn().mockResolvedValue({ access_token: 'good', expires_in: 3600 }), start: vi.fn(), disconnect: vi.fn() };
    const { result } = setup(api);
    drive.createDraft.mockRejectedValueOnce(new Error('quota'));
    await act(async () => { await expect(result.current.songwriter.createDraft('Title: New')).rejects.toThrow('quota'); });
    expect(drive.createDraft).toHaveBeenCalledTimes(1);
    expect(fs.createDraft).not.toHaveBeenCalled();
  });

  it('disconnect while restore is pending blocks creation despite connected UI', async () => {
    const api = { token: vi.fn().mockResolvedValue({ access_token: 'expired', expires_in: 1 }), start: vi.fn(), disconnect: vi.fn() };
    const { result } = setup(api);
    await waitFor(() => expect(result.current.storage.status).toBe('connected'));
    let finishToken!: (value: { access_token: string; expires_in: number }) => void;
    let finishDisconnect!: () => void;
    api.token.mockImplementationOnce(() => new Promise((resolve) => { finishToken = resolve; }));
    api.disconnect.mockImplementationOnce(() => new Promise<void>((resolve) => { finishDisconnect = resolve; }));
    let creation!: Promise<string>;
    let disconnection!: Promise<void>;
    act(() => { creation = result.current.songwriter.createDraft('Title: New'); });
    const rejection = expect(creation).rejects.toThrow(/Can't reach Google Drive/);
    act(() => { disconnection = result.current.storage.disconnect(); });
    await act(async () => { finishToken({ access_token: 'late', expires_in: 3600 }); await rejection; });
    expect(drive.createDraft).not.toHaveBeenCalled();
    expect(fs.createDraft).not.toHaveBeenCalled();
    await act(async () => { finishDisconnect(); await disconnection; });
  });

  it('account switch while the probe is pending cancels creation before either write', async () => {
    let resolve!: (value: { access_token: string; expires_in: number }) => void;
    const api = { token: vi.fn(() => new Promise<{ access_token: string; expires_in: number }>((r) => { resolve = r; })), start: vi.fn(), disconnect: vi.fn() };
    const { result, rerender } = setup(api);
    const pending = result.current.songwriter.createDraft('Title: New');
    const rejection = expect(pending).rejects.toThrow(/account changed/);
    auth.user = null;
    rerender();
    await act(async () => { resolve({ access_token: 'stale', expires_in: 3600 }); await rejection; });
    expect(fs.createDraft).not.toHaveBeenCalled();
    expect(drive.createDraft).not.toHaveBeenCalled();
  });
});
