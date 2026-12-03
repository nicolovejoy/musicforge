// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OnboardingModal } from './OnboardingModal';
const h = vi.hoisted(() => ({
  profile: null as { displayName?: string } | null,
  createProfile: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { displayName: 'Test' } }) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: h.profile, createProfile: h.createProfile }),
}));
beforeEach(() => {
  h.profile = null;
  h.createProfile.mockClear();
});
afterEach(cleanup);

it('saves the trimmed name and the chosen instrument on Continue', async () => {
  render(<OnboardingModal />);
  const submit = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: '  Dana  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Trumpet' }));
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  await waitFor(() => expect(h.createProfile).toHaveBeenCalledTimes(1));
  expect(h.createProfile).toHaveBeenCalledWith({ instrument: 'trumpet', displayName: 'Dana' });
});

it('starts the name with the sign-in name when there is no profile', () => {
  render(<OnboardingModal />);
  expect((screen.getByLabelText('Display Name') as HTMLInputElement).value).toBe('Test');
});

it('starts the name with the profile\'s name when a profile exists, and lets it change (#999)', async () => {
  h.profile = { displayName: 'Stage Name' };
  render(<OnboardingModal />);
  const name = screen.getByLabelText('Display Name') as HTMLInputElement;
  expect(name.value).toBe('Stage Name');
  fireEvent.change(name, { target: { value: 'New Name' } });
  fireEvent.click(screen.getByRole('button', { name: 'Piano' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(h.createProfile).toHaveBeenCalledWith({ instrument: 'piano', displayName: 'New Name' }));
});

it('falls back to the sign-in name when the profile has no name', () => {
  h.profile = {};
  render(<OnboardingModal />);
  expect((screen.getByLabelText('Display Name') as HTMLInputElement).value).toBe('Test');
});

it('moves the outline between onboarding instrument choices', () => {
  render(<OnboardingModal />);
  const piano = screen.getByRole('button', { name: 'Piano' });
  const trumpet = screen.getByRole('button', { name: 'Trumpet' });
  expect(piano.classList.contains('outline-accent-strong')).toBe(false);
  fireEvent.click(piano);
  expect(piano.classList.contains('outline-accent-strong')).toBe(true);
  expect(trumpet.classList.contains('outline-accent-strong')).toBe(false);
  fireEvent.click(trumpet);
  expect(trumpet.classList.contains('outline-accent-strong')).toBe(true);
  expect(piano.classList.contains('outline-accent-strong')).toBe(false);
});

it('paints on the studio ground, since its backdrop is a fixed dark gradient (#831)', () => {
  const { container } = render(<OnboardingModal />);
  expect((container.firstElementChild as HTMLElement).getAttribute('data-ground')).toBe('studio');
});
