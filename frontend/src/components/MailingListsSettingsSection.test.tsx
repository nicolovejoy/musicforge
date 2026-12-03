// @vitest-environment happy-dom
//
// Mock pattern: PDFViewer.toolbarPrefs.test.tsx (mutable vi.hoisted state
// fed through a mocked useUserProfile).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { MailingListPrefs } from '@/utils/mailingListsLogic';

afterEach(cleanup);

const profileState = vi.hoisted(() => ({
  mailingLists: undefined as MailingListPrefs | undefined,
}));
const setMailingListItem = vi.hoisted(() => vi.fn());

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ mailingLists: profileState.mailingLists, setMailingListItem }),
}));

import { MailingListsSettingsSection } from './MailingListsSettingsSection';

describe('MailingListsSettingsSection (#398)', () => {
  it('unset: the Product updates switch is OFF (opt-in), with its exact label', () => {
    profileState.mailingLists = undefined;
    render(<MailingListsSettingsSection />);

    expect(screen.getByText('Occasional product updates from Nico, by email')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Subscribe to Occasional product updates from Nico, by email' }).getAttribute('aria-checked')).toBe('false');
  });

  it('a stored opt-in renders as ON', () => {
    profileState.mailingLists = { productUpdates: true };
    render(<MailingListsSettingsSection />);

    expect(screen.getByRole('switch', { name: 'Subscribe to Occasional product updates from Nico, by email' }).getAttribute('aria-checked')).toBe('true');
  });

  it('clicking a switch calls setMailingListItem with the toggled value', () => {
    profileState.mailingLists = undefined;
    render(<MailingListsSettingsSection />);

    fireEvent.click(screen.getByRole('switch', { name: 'Subscribe to Occasional product updates from Nico, by email' }));
    expect(setMailingListItem).toHaveBeenCalledWith('productUpdates', true);
  });
});
