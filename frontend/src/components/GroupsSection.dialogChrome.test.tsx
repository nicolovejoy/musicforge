// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { GroupsSection } from './GroupsSection';
import { __resetDialogStack } from '@/utils/dialogStack';
import type { Group } from '@/types/group';

/**
 * #416/#417 — the Bands sub-modals are dialogs, and Escape inside one closes
 * only that one.
 *
 * These three modals live inside GroupsSection, which is itself rendered inside
 * the Settings → Bands sheet. Before this change none of them had Escape
 * handling at all, so the key fell through to the sheet's own `document`
 * listener and closed the sheet out from under them — the #417 bug. They also
 * had no `role="dialog"`, so a screen reader announced them as ordinary page
 * content sitting on top of the page they had covered.
 *
 * Mocks copied from the sibling GroupsSection.joinFailure.test.tsx: the real
 * contexts want Firebase.
 */

const group: Group = {
  id: 'g1',
  name: 'Friday Jazz Trio',
  code: 'bebop-monk-cool',
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({
    groups: [group],
    loading: false,
    loaded: true,
    error: null,
    refreshGroups: vi.fn(),
    createGroup: vi.fn(),
    joinGroup: vi.fn(),
    leaveGroup: vi.fn(),
    disbandGroup: vi.fn(),
    evictMember: vi.fn(),
    transferOwnership: vi.fn(),
    getMembers: vi.fn(async () => []),
    getUnsharePreview: vi.fn(async () => ({ count: 0, setlists: [] })),
  }),
}));

// GroupsSection reads useAuth() (isBandOwner/leaveBlockedReason gating) —
// without this mock, AuthContext reaches ../firebase and throws
// auth/invalid-api-key under vitest with no real config.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map<string, string>()),
}));

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

const openDialog = () => screen.getByRole('dialog');

describe('the Bands sub-modals are real dialogs', () => {
  it.each([
    ['Create Band', 'Create Band'],
    ['Join Band', 'Join Band'],
  ])('%s opens a labelled modal dialog', (buttonName, heading) => {
    render(<GroupsSection />);
    fireEvent.click(screen.getByRole('button', { name: buttonName }));

    const dialog = openDialog();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe(screen.getByRole('heading', { name: heading }).id);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('closes the open sub-modal on Escape', () => {
    render(<GroupsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Create Band' }));
    expect(screen.queryByRole('dialog')).not.toBeNull();

    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives the sub-modal X button an accessible name', () => {
    render(<GroupsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Join Band' }));
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('limits a band name to the backend maximum before submission', () => {
    render(<GroupsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Create Band' }));

    expect(screen.getByPlaceholderText('e.g., Friday Jazz Trio').getAttribute('maxlength')).toBe('100');
  });
});
