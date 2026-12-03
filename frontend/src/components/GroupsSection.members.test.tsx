// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupsSection } from './GroupsSection';
import { __resetDialogStack } from '@/utils/dialogStack';
import { BAND_ACTIONS_COPY } from './bandActionsLogic';
import type { Group } from '@/types/group';

// #818: Make owner and Remove in the members modal confirm through the
// app's own dialog, not window.confirm, and their errors never alert().

const group: Group = {
  id: 'group-1',
  name: 'Friday Jazz Trio',
  code: 'bebop-monk-cool',
  ownerId: 'owner-1',
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
const evictMember = vi.fn();
const transferOwnership = vi.fn();
const getMembers = vi.fn();

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({
    groups: [group],
    loading: false,
    refreshing: false,
    loaded: true,
    error: null,
    refreshGroups: vi.fn(),
    createGroup: vi.fn(),
    joinGroup: vi.fn(),
    leaveGroup: vi.fn(),
    disbandGroup: vi.fn(),
    evictMember,
    transferOwnership,
    getMembers,
    getUnsharePreview: vi.fn(async () => ({ count: 0, setlists: [] })),
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'owner-1' } }) }));
vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map([['member-2', 'Ella']])),
}));

beforeEach(() => {
  vi.stubGlobal('confirm', vi.fn());
  vi.stubGlobal('alert', vi.fn());
  getMembers.mockResolvedValue([
    { userId: 'owner-1', role: 'admin', joinedAt: new Date(0) },
    { userId: 'member-2', role: 'member', joinedAt: new Date(0) },
  ]);
  evictMember.mockResolvedValue(undefined);
  transferOwnership.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  __resetDialogStack();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function openMembers() {
  render(<GroupsSection />);
  fireEvent.click(screen.getByRole('button', { name: 'View members' }));
  await act(async () => {});
}

const dialogs = () => screen.getAllByRole('dialog');
const innermost = () => dialogs()[dialogs().length - 1];

function expectNoNativeDialogs() {
  expect(window.confirm).not.toHaveBeenCalled();
  expect(window.alert).not.toHaveBeenCalled();
}

describe('Make owner', () => {
  it('opens a confirmation naming the member and the band; Cancel does nothing', async () => {
    await openMembers();
    fireEvent.click(screen.getByRole('button', { name: 'Make Ella owner' }));

    expect(dialogs()).toHaveLength(2);
    expect(innermost().textContent).toContain('Make Ella the owner of Friday Jazz Trio? You will become a regular member.');
    expect(innermost().contains(document.activeElement)).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(dialogs()).toHaveLength(1);
    expect(transferOwnership).not.toHaveBeenCalled();
    expectNoNativeDialogs();
  });

  it('Escape closes only the confirmation, leaving the members modal', async () => {
    await openMembers();
    fireEvent.click(screen.getByRole('button', { name: 'Make Ella owner' }));
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });

    expect(dialogs()).toHaveLength(1);
    expect(transferOwnership).not.toHaveBeenCalled();
    expectNoNativeDialogs();
  });

  it('only the dialog confirm transfers', async () => {
    await openMembers();
    fireEvent.click(screen.getByRole('button', { name: 'Make Ella owner' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make owner' }));
    await act(async () => {});

    expect(transferOwnership).toHaveBeenCalledWith('group-1', 'member-2');
    expect(dialogs()).toHaveLength(1);
    expectNoNativeDialogs();
  });

  it('a failed transfer shows its message in the dialog, never alert()', async () => {
    transferOwnership.mockRejectedValue(new Error('Transfer refused'));
    await openMembers();
    fireEvent.click(screen.getByRole('button', { name: 'Make Ella owner' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make owner' }));
    await act(async () => {});

    expect(dialogs()).toHaveLength(2);
    expect(innermost().textContent).toContain('Transfer refused');
    expectNoNativeDialogs();
  });
});

describe('Remove member', () => {
  it('opens a confirmation naming the member and the band; only confirm removes', async () => {
    await openMembers();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Ella' }));

    expect(innermost().textContent).toContain('Remove Ella from Friday Jazz Trio?');
    expect(evictMember).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await act(async () => {});

    expect(evictMember).toHaveBeenCalledWith('group-1', 'member-2');
    expect(dialogs()).toHaveLength(1);
    expectNoNativeDialogs();
  });

  it('Cancel removes nobody', async () => {
    await openMembers();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Ella' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(evictMember).not.toHaveBeenCalled();
    expect(dialogs()).toHaveLength(1);
    expectNoNativeDialogs();
  });
});

// #822: a remove or make-owner that times out may have gone through. The
// modal holds the band as it was opened, so the line sends the reader back
// through the members list; the confirm is usable again.
describe('a member action that times out', () => {
  const timeoutError = () => Object.assign(new Error('Request timed out'), { mfTimeout: true });

  it.each([
    ['Remove', 'Remove Ella', 'Remove', evictMember, BAND_ACTIONS_COPY.removeTimedOut],
    ['Make owner', 'Make Ella owner', 'Make owner', transferOwnership, BAND_ACTIONS_COPY.transferTimedOut],
  ] as const)('%s shows the timed-out line and enables the confirm again', async (_name, rowButton, confirmLabel, action, line) => {
    action.mockRejectedValue(timeoutError());
    await openMembers();
    fireEvent.click(screen.getByRole('button', { name: rowButton }));
    const dialog = innermost();
    const confirm = within(dialog).getByRole('button', { name: confirmLabel }) as HTMLButtonElement;
    fireEvent.click(confirm);
    await act(async () => {});

    expect(dialogs()).toHaveLength(2);
    expect(dialog.textContent).toContain(line);
    expect(dialog.textContent).not.toContain('Request timed out');
    expect(confirm.disabled).toBe(false);
    expectNoNativeDialogs();
  });
});
