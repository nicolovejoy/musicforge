import { describe, it, expect } from 'vitest';
import { storageSectionFlags } from './storageSectionLogic';

const base = { signedIn: true, status: 'disconnected' as const, remembered: null as boolean | null, hasConnectedBefore: false };

describe('storageSectionFlags', () => {
  it('shows for any signed-in account with no grant and no history, with Connect', () => {
    const f = storageSectionFlags({ ...base, remembered: false });
    expect(f).toEqual({ shown: true, connected: false, showDisconnect: false, showReconnect: true });
  });

  it('shows while the grant is still unknown, and after a probe that failed', () => {
    expect(storageSectionFlags(base).shown).toBe(true);
    expect(storageSectionFlags({ ...base, status: 'error' }).shown).toBe(true);
  });

  it('renders nothing signed out, whatever the connection says', () => {
    const hidden = { shown: false, connected: false, showDisconnect: false, showReconnect: false };
    expect(storageSectionFlags({ ...base, signedIn: false, remembered: false })).toEqual(hidden);
    expect(storageSectionFlags({ signedIn: false, status: 'connected', remembered: true, hasConnectedBefore: true })).toEqual(hidden);
  });

  it('shows a live connection with Disconnect only', () => {
    const f = storageSectionFlags({ ...base, status: 'connected' });
    expect(f).toMatchObject({ shown: true, connected: true, showDisconnect: true, showReconnect: false });
  });

  it('offers Disconnect on an unavailable remembered grant so it can be revoked', () => {
    expect(storageSectionFlags({ ...base, status: 'error', remembered: true }).showDisconnect).toBe(true);
    // The server has not answered yet, but this device connected before.
    expect(storageSectionFlags({ ...base, status: 'error', remembered: null, hasConnectedBefore: true }).showDisconnect).toBe(true);
    // The server says there is no grant: the history hint no longer counts, and the section offers Connect.
    const noGrant = storageSectionFlags({ ...base, status: 'error', remembered: false, hasConnectedBefore: true });
    expect(noGrant).toMatchObject({ shown: true, showDisconnect: false, showReconnect: true });
  });

  it('offers Reconnect to an account that is not connected, on a configured build only', () => {
    const f = storageSectionFlags({ signedIn: true, status: 'error', remembered: true, hasConnectedBefore: true });
    expect(f.showReconnect).toBe(true);
    expect(storageSectionFlags({ signedIn: true, status: 'unconfigured', remembered: true, hasConnectedBefore: true }).showReconnect).toBe(false);
  });
});
