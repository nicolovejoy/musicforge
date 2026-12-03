// @vitest-environment happy-dom
// #1097: the "Confirm your email" screen. Presentational: the parent owns the
// mount, the continue and the sign-out (App.consentGate.test.tsx); the resend
// pending, result and cooldown are this component's.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { EmailConfirmScreen } from './EmailConfirmScreen';
import { RESEND_COOLDOWN_MS } from './emailConfirmLogic';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const LONG_AGO = 'Mon, 01 Sep 2025 10:00:00 GMT';
const SENT_TEXT = 'We sent a link to new@example.com. Open it to confirm this is your address.';
const UNSENT_TEXT = "Confirm new@example.com is your address: we'll send you a link.";

/** By default the sign-up's link went out in this page load, as it does on
 *  the screen right after sign-up. */
function renderScreen(props: {
  onResend?: () => Promise<void>;
  onContinue?: () => void;
  onSignOut?: () => void;
  sentThisLoad?: boolean;
  createdAt?: string;
} = {}) {
  const onResend = vi.fn(props.onResend ?? (() => Promise.resolve()));
  const onContinue = vi.fn(props.onContinue ?? (() => {}));
  const onSignOut = vi.fn(props.onSignOut ?? (() => {}));
  render(
    <EmailConfirmScreen
      email="new@example.com"
      sentThisLoad={props.sentThisLoad ?? true}
      createdAt={props.createdAt}
      onResend={onResend}
      onContinue={onContinue}
      onSignOut={onSignOut}
    />,
  );
  return { onResend, onContinue, onSignOut };
}

const resendButton = () => screen.getByRole('button', { name: 'Resend the link' });
const sendButton = () => screen.getByRole('button', { name: 'Send the link' });

describe('EmailConfirmScreen (#1097)', () => {
  it('shows the title, the address and that it can wait', () => {
    renderScreen();
    expect(screen.getByRole('heading', { level: 1, name: 'Confirm your email' })).toBeTruthy();
    expect(screen.getByText(SENT_TEXT)).toBeTruthy();
    expect(
      screen.getByText('You can keep going and confirm later. Sharing a setlist and email updates wait until you do.'),
    ).toBeTruthy();
  });

  it('an account made long ago with no send this load is not told a link was sent', () => {
    renderScreen({ sentThisLoad: false, createdAt: LONG_AGO });
    expect(screen.getByText(UNSENT_TEXT)).toBeTruthy();
    expect(screen.queryByText(/We sent a link/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resend the link' })).toBeNull();
    expect((sendButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it('a first send that succeeds says Sent, then the screen and the button speak of the link sent', async () => {
    const { onResend } = renderScreen({ sentThisLoad: false, createdAt: LONG_AGO });
    await act(async () => { fireEvent.click(sendButton()); });

    expect(onResend).toHaveBeenCalledTimes(1);
    const live = screen.getByText('Sent. Check Spam too.');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(screen.queryByText('Sent again. Check Spam too.')).toBeNull();
    expect(screen.getByText(SENT_TEXT)).toBeTruthy();
    expect(resendButton()).toBeTruthy();
  });

  it('a first send that fails keeps the wording that claims nothing', async () => {
    renderScreen({ sentThisLoad: false, createdAt: LONG_AGO, onResend: () => Promise.reject(new Error('network')) });
    await act(async () => { fireEvent.click(sendButton()); });
    expect(screen.getByText("Couldn't send the link. Try again in a minute.")).toBeTruthy();
    expect(screen.getByText(UNSENT_TEXT)).toBeTruthy();
    expect(sendButton()).toBeTruthy();
  });

  it('an account made in the last 24 hours is told its sign-up sent the link', () => {
    vi.useFakeTimers();
    const now = Date.parse('2026-11-26T18:00:00Z');
    vi.setSystemTime(now);
    renderScreen({ sentThisLoad: false, createdAt: new Date(now - 3 * 3_600_000).toUTCString() });
    expect(screen.getByText(SENT_TEXT)).toBeTruthy();
    expect(resendButton()).toBeTruthy();
  });

  it('resends, shows the pending text, then that it was sent', async () => {
    let finish: () => void = () => {};
    const { onResend } = renderScreen({ onResend: () => new Promise<void>((r) => { finish = r; }) });

    fireEvent.click(resendButton());
    expect(onResend).toHaveBeenCalledTimes(1);
    const pending = screen.getByRole('button', { name: 'Sending…' }) as HTMLButtonElement;
    expect(pending.disabled).toBe(true);

    await act(async () => { finish(); });
    const live = screen.getByText('Sent again. Check Spam too.');
    expect(live.getAttribute('aria-live')).toBe('polite');
  });

  it('says it could not send when the resend fails', async () => {
    renderScreen({ onResend: () => Promise.reject(new Error('auth/too-many-requests')) });
    await act(async () => { fireEvent.click(resendButton()); });
    const live = screen.getByText("Couldn't send the link. Try again in a minute.");
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(screen.queryByText('Sent again. Check Spam too.')).toBeNull();
  });

  it('holds the button through the cooldown, then lets it send again', async () => {
    vi.useFakeTimers();
    const { onResend } = renderScreen();
    await act(async () => { fireEvent.click(resendButton()); });
    expect(onResend).toHaveBeenCalledTimes(1);

    expect((resendButton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(resendButton());
    expect(onResend).toHaveBeenCalledTimes(1);

    await act(async () => { vi.advanceTimersByTime(RESEND_COOLDOWN_MS - 1); });
    expect((resendButton() as HTMLButtonElement).disabled).toBe(true);

    await act(async () => { vi.advanceTimersByTime(1); });
    expect((resendButton() as HTMLButtonElement).disabled).toBe(false);
    await act(async () => { fireEvent.click(resendButton()); });
    expect(onResend).toHaveBeenCalledTimes(2);
  });

  it('holds the button after a failed send as well', async () => {
    vi.useFakeTimers();
    const { onResend } = renderScreen({ onResend: () => Promise.reject(new Error('network')) });
    await act(async () => { fireEvent.click(resendButton()); });
    expect((resendButton() as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { vi.advanceTimersByTime(RESEND_COOLDOWN_MS); });
    expect((resendButton() as HTMLButtonElement).disabled).toBe(false);
    expect(onResend).toHaveBeenCalledTimes(1);
  });

  it('right after sign-up, holds the button for the rest of the cooldown from the sign-up’s own send', async () => {
    vi.useFakeTimers();
    const now = Date.parse('2026-11-26T18:00:00Z');
    vi.setSystemTime(now);
    render(
      <EmailConfirmScreen
        email="new@example.com"
        createdAt={new Date(now - 10_000).toUTCString()}
        onResend={() => Promise.resolve()}
        onContinue={() => {}}
        onSignOut={() => {}}
      />,
    );
    expect((resendButton() as HTMLButtonElement).disabled).toBe(true);
    expect((document.querySelector('[aria-live="polite"]') as HTMLElement).textContent).toBe('');
    await act(async () => { vi.advanceTimersByTime(RESEND_COOLDOWN_MS - 10_000); });
    expect((resendButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it('continues for now', () => {
    const { onContinue, onResend, onSignOut } = renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Continue for now' }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onResend).not.toHaveBeenCalled();
    expect(onSignOut).not.toHaveBeenCalled();
  });

  it('signs out', () => {
    const { onContinue, onSignOut } = renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
  });
});
