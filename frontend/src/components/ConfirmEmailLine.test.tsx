// @vitest-environment happy-dom
// #1097: the line that asks an unconfirmed account to confirm its email, in
// Settings and where a share is refused. It reads the account from the auth
// context and resends through it.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { RESEND_COOLDOWN_MS } from './emailConfirmLogic';

const NOW = Date.parse('2026-11-26T18:00:00Z');
const LONG_AGO = 'Mon, 01 Sep 2025 10:00:00 GMT';

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
}));

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => h.auth }));

import { ConfirmEmailLine } from './ConfirmEmailLine';

const UNSENT = 'Confirm your email to share setlists and get email updates.';
const SENT = 'Confirm your email to share setlists and get email updates. We sent a link to old@example.com.';

function asked(over: Record<string, unknown> = {}) {
  return {
    user: { uid: 'u1', email: 'old@example.com', metadata: { creationTime: LONG_AGO } },
    needsEmailConfirmation: true,
    confirmationSentThisLoad: false,
    resendVerification: vi.fn(() => Promise.resolve()),
    ...over,
  };
}

const resendButton = () => screen.getByRole('button', { name: 'Resend the link' }) as HTMLButtonElement;
const sendButton = () => screen.getByRole('button', { name: 'Send the link' }) as HTMLButtonElement;

beforeEach(() => {
  h.auth = asked();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ConfirmEmailLine (#1097)', () => {
  it('renders nothing for an account that is not asked', () => {
    h.auth = asked({ needsEmailConfirmation: false });
    const { container } = render(<ConfirmEmailLine />);
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing with a `{ user }`-only context', () => {
    h.auth = { user: { uid: 'u1', email: 'old@example.com' } };
    const { container } = render(<ConfirmEmailLine />);
    expect(container.innerHTML).toBe('');
  });

  it('an account made long ago, with no send this load, is not told a link was sent', () => {
    render(<ConfirmEmailLine />);
    expect(screen.getByText(UNSENT)).toBeTruthy();
    expect(screen.queryByText(/We sent a link/)).toBeNull();
    // Nor offered to send it "again".
    expect(screen.queryByRole('button', { name: 'Resend the link' })).toBeNull();
    expect(sendButton().disabled).toBe(false);
  });

  it('after a first send succeeds, says Sent, the line says the link went to the address, and the button turns to Resend', async () => {
    const { resendVerification } = h.auth as ReturnType<typeof asked>;
    render(<ConfirmEmailLine />);

    await act(async () => { fireEvent.click(sendButton()); });

    expect(resendVerification).toHaveBeenCalledTimes(1);
    expect(screen.getByText(SENT)).toBeTruthy();
    const live = screen.getByText('Sent. Check Spam too.');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(screen.queryByText('Sent again. Check Spam too.')).toBeNull();
    expect(resendButton()).toBeTruthy();
  });

  it('after the first send, the next one says Sent again', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    render(<ConfirmEmailLine />);
    await act(async () => { fireEvent.click(sendButton()); });
    expect(screen.getByText('Sent. Check Spam too.')).toBeTruthy();

    await act(async () => { vi.advanceTimersByTime(RESEND_COOLDOWN_MS); });
    await act(async () => { fireEvent.click(resendButton()); });
    expect(screen.getByText('Sent again. Check Spam too.')).toBeTruthy();
  });

  it('once the context records a send this load, says the link went to the address and offers Resend', async () => {
    h.auth = asked({ confirmationSentThisLoad: true });
    render(<ConfirmEmailLine />);
    expect(screen.getByText(SENT)).toBeTruthy();
    await act(async () => { fireEvent.click(resendButton()); });
    expect(screen.getByText('Sent again. Check Spam too.')).toBeTruthy();
  });

  it('a failed send says so and keeps the line and the button that claim nothing', async () => {
    h.auth = asked({ resendVerification: vi.fn(() => Promise.reject(new Error('auth/too-many-requests'))) });
    render(<ConfirmEmailLine />);
    await act(async () => { fireEvent.click(sendButton()); });
    expect(screen.getByText("Couldn't send the link. Try again in a minute.")).toBeTruthy();
    expect(screen.getByText(UNSENT)).toBeTruthy();
    expect(sendButton()).toBeTruthy();
  });

  it('shows the pending text and makes one call for a double tap', async () => {
    let finish: () => void = () => {};
    const resendVerification = vi.fn(() => new Promise<void>((r) => { finish = r; }));
    h.auth = asked({ resendVerification });
    render(<ConfirmEmailLine />);

    fireEvent.click(sendButton());
    const pending = screen.getByRole('button', { name: 'Sending…' }) as HTMLButtonElement;
    expect(pending.disabled).toBe(true);
    fireEvent.click(pending);
    expect(resendVerification).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
  });

  it('an account made seconds ago holds the button for the rest of the cooldown, saying nothing new', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    h.auth = asked({
      user: { uid: 'u1', email: 'old@example.com', metadata: { creationTime: new Date(NOW - 5_000).toUTCString() } },
    });
    render(<ConfirmEmailLine />);

    // Its sign-up sent the link: the line says so.
    expect(screen.getByText(SENT)).toBeTruthy();
    expect(resendButton().disabled).toBe(true);
    const live = document.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(live.textContent).toBe('');

    await act(async () => { vi.advanceTimersByTime(RESEND_COOLDOWN_MS - 5_000 - 1); });
    expect(resendButton().disabled).toBe(true);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(resendButton().disabled).toBe(false);
  });
});
