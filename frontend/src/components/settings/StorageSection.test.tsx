// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const storage = vi.hoisted(() => ({
  status: 'disconnected' as string,
  store: { listCharts: vi.fn(async () => [] as unknown[]) } as { listCharts: () => Promise<unknown[]> } | null,
  version: 0, error: null as string | null, remembered: null as boolean | null, hasConnectedBefore: false,
  restore: vi.fn(async () => false),
  connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}), mutate: vi.fn(),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));

const auth = vi.hoisted(() => ({ user: { email: 'owner@example.com' } as { email?: string } | null }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));

import { BrowserRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

function render(ui: ReactNode) { return rtlRender(<BrowserRouter>{ui}</BrowserRouter>); }

import { StorageSection } from './StorageSection';

describe('StorageSection', () => {
  beforeEach(() => {
    storage.status = 'disconnected';
    storage.error = null;
    storage.remembered = null;
    storage.hasConnectedBefore = false;
    storage.connect.mockClear();
    storage.restore.mockClear();
    storage.disconnect.mockReset().mockResolvedValue(undefined);
    window.history.replaceState({}, "", "/settings");
    auth.user = { email: 'owner@example.com' };
  });

  afterEach(() => {
    cleanup();
  });

  it('probes when storage settings open while disconnected', () => {
    const view = render(<StorageSection />);
    expect(storage.restore).toHaveBeenCalledTimes(1);
    view.unmount();
    render(<StorageSection />);
    expect(storage.restore).toHaveBeenCalledTimes(2);
  });
  it('does not re-probe a connected store when settings open', () => {
    storage.status = 'connected';
    storage.store = { listCharts: vi.fn(async () => []) };
    const view = render(<StorageSection />);
    expect(storage.restore).not.toHaveBeenCalled();
    view.unmount();
    render(<StorageSection />);
    expect(storage.restore).not.toHaveBeenCalled();
  });
  it('offers Connect when disconnected and calls connect', () => {
    storage.status = 'disconnected';
    render(<StorageSection />);
    const btn = screen.getByRole('button', { name: 'Connect Google Drive' });
    fireEvent.click(btn);
    expect(storage.connect).toHaveBeenCalled();
    expect(screen.getByText(/saved to a MusicForge folder/)).toBeTruthy();
  });
  it('shows connected state and confirms before disconnecting', async () => {
    storage.status = 'connected';
    storage.store = { listCharts: vi.fn(async () => [{}, {}, {}]) };
    render(<StorageSection />);
    expect(screen.getByText('Google Drive connected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(storage.disconnect).not.toHaveBeenCalled();
    expect(await screen.findByText(/3 songs you have stored on Google Drive/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Disconnect' })[1]);
    expect(storage.disconnect).toHaveBeenCalled();
  });
  it('keeps Tab contained inside the disconnect confirm dialog', () => {
    storage.status = 'connected';
    render(<StorageSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    // Cancel, then Disconnect — Tab from the last must wrap to the first.
    const confirmDisconnect = screen.getAllByRole('button', { name: 'Disconnect' })[1];
    confirmDisconnect.focus();
    fireEvent.keyDown(confirmDisconnect, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });
  it('cancels the disconnect confirm without disconnecting', () => {
    storage.status = 'connected';
    render(<StorageSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(storage.disconnect).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('disables the button while connecting', () => {
    storage.status = 'connecting';
    render(<StorageSection />);
    expect((screen.getByRole('button', { name: 'Connecting…' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('shows the error line and re-enables the button on error', () => {
    storage.status = 'error'; storage.error = 'Could not connect to Google Drive. Try again.';
    render(<StorageSection />);
    expect(screen.getByRole('alert').textContent).toContain('Could not connect');
    expect((screen.getByRole('button', { name: 'Connect Google Drive' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('explains when the build has no client id', () => {
    storage.status = 'unconfigured';
    render(<StorageSection />);
    expect(screen.getByText('Google Drive is not configured on this build')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
  // The Drive allowlist is gone: any signed-in account gets the section.
  it('shows the section and Connect to a signed-in account with no grant', () => {
    auth.user = { email: 'someone-else@example.com' };
    storage.status = 'disconnected';
    storage.remembered = false;
    render(<StorageSection />);
    expect(screen.getByText('Storage')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Google Drive' }));
    expect(storage.connect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });
  it('shows the section and Connect to an account with no email (some Apple sign-ins)', () => {
    auth.user = {};
    storage.status = 'disconnected';
    storage.remembered = false;
    render(<StorageSection />);
    expect(screen.getByRole('button', { name: 'Connect Google Drive' })).toBeTruthy();
  });
  it('renders nothing signed out', () => {
    auth.user = null;
    storage.status = 'disconnected';
    storage.remembered = false;
    const { container } = render(<StorageSection />);
    expect(container.firstChild).toBeNull();
  });
  it('shows a connected store with Disconnect only', () => {
    auth.user = { email: 'someone-else@example.com' };
    storage.status = 'connected';
    render(<StorageSection />);
    expect(screen.getByText('Google Drive connected')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect Google Drive' })).toBeNull();
  });
  it('offers Reconnect alongside Disconnect to any account whose grant is unavailable', () => {
    auth.user = { email: 'someone-else@example.com' };
    storage.status = 'error';
    storage.hasConnectedBefore = true;
    render(<StorageSection />);
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reconnect Google Drive' })).toBeTruthy();
  });
  it('keeps Disconnect, with no Reconnect, when OAuth is unconfigured', () => {
    auth.user = { email: 'someone-else@example.com' };
    storage.status = 'unconfigured';
    storage.hasConnectedBefore = true;
    render(<StorageSection />);
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Connect Google Drive/ })).toBeNull();
  });
  it('offers Connect to a never-connected account after a failed probe', () => {
    auth.user = { email: 'someone-else@example.com' };
    storage.status = 'error';
    render(<StorageSection />);
    expect(screen.getByRole('button', { name: 'Connect Google Drive' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });
  it('lets a successful server probe override an old historical hint: Connect, no Disconnect', () => {
    auth.user = { email: 'someone-else@example.com' };
    storage.status = 'error';
    storage.remembered = false;
    storage.hasConnectedBefore = true;
    render(<StorageSection />);
    expect(screen.getByRole('button', { name: 'Connect Google Drive' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });
});

it('keeps disconnect confirmation open on failure and closes after retry', async () => {
  auth.user = { email: 'owner@example.com' };
  storage.status = 'connected'; storage.error = null;
  storage.disconnect.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  render(<StorageSection />);
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Disconnect' })[1]);
  await waitFor(() => expect((screen.getAllByRole('button', { name: 'Disconnect' })[1] as HTMLButtonElement).disabled).toBe(false));
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Disconnect' })[1]);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  cleanup();
});

it('shows a disconnect failure only inside the dialog and clears it on reopening', async () => {
  auth.user = { email: 'owner@example.com' };
  storage.status = 'connected'; storage.error = null;
  storage.disconnect.mockRejectedValueOnce(new Error('offline'));
  render(<StorageSection />);
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Disconnect' })[1]);
  expect((await screen.findByRole('alert')).closest('[role="dialog"]')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
  expect(screen.queryByRole('alert')).toBeNull();
  cleanup();
});
