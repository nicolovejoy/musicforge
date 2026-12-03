// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupsSection } from './GroupsSection';
import { __resetDialogStack } from '@/utils/dialogStack';
import { BAND_ACTIONS_COPY } from './bandActionsLogic';
import type { Group, GroupMember } from '@/types/group';

// #818: Delete shows progress at once, confirms in the app's own dialog
// (never window.confirm), and errors never go through alert().

const group: Group = {
  id: 'group-1',
  name: 'Friday Jazz Trio',
  code: 'bebop-monk-cool',
  ownerId: 'owner-1',
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
const getMembers = vi.fn();
const getUnsharePreview = vi.fn();
const disbandGroup = vi.fn();
const leaveGroup = vi.fn();
// Mutable so the Leave case can make the user a plain member (an owner's
// leave is always blocked by leaveBlockedReason).
const ctx = vi.hoisted(() => ({ groups: [] as Group[], refreshing: false, error: null as string | null }));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({
    groups: ctx.groups,
    loading: false,
    refreshing: ctx.refreshing,
    loaded: true,
    error: ctx.error,
    refreshGroups: vi.fn(),
    createGroup: vi.fn(),
    joinGroup: vi.fn(),
    leaveGroup,
    disbandGroup,
    evictMember: vi.fn(),
    transferOwnership: vi.fn(),
    getMembers,
    getUnsharePreview,
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'owner-1' } }) }));
vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map<string, string>()),
}));

const members: GroupMember[] = [
  { userId: 'owner-1', role: 'admin', joinedAt: new Date(0) },
  { userId: 'member-2', role: 'member', joinedAt: new Date(0) },
];
const previewText =
  'Delete band "Friday Jazz Trio"? This deletes the band and removes 2 members. These setlists will stop being shared with the band: "Autumn Leaves". No setlist will be deleted; each will stay with its owner.';

beforeEach(() => {
  ctx.groups = [group];
  ctx.refreshing = false;
  ctx.error = null;
  vi.stubGlobal('confirm', vi.fn());
  vi.stubGlobal('alert', vi.fn());
  getMembers.mockResolvedValue(members);
  getUnsharePreview.mockResolvedValue({
    count: 1,
    setlists: [{ id: 's1', title: 'Autumn Leaves', ownerId: 'owner-1' }],
  });
  disbandGroup.mockResolvedValue({ membersRemoved: 2, setlistsDeleted: 0 });
  leaveGroup.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  __resetDialogStack();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const deleteButton = () => screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement;

async function clickDelete() {
  render(<GroupsSection />);
  fireEvent.click(deleteButton());
  await act(async () => {});
}

function expectNoNativeDialogs() {
  expect(window.confirm).not.toHaveBeenCalled();
  expect(window.alert).not.toHaveBeenCalled();
}

describe('Delete band: progress while the preflight runs', () => {
  it('reads "Checking…" and is disabled until both preflight calls settle', async () => {
    let settleMembers: (m: GroupMember[]) => void = () => {};
    getMembers.mockReturnValue(new Promise<GroupMember[]>((resolve) => { settleMembers = resolve; }));

    await clickDelete();

    const pending = screen.getByRole('button', { name: 'Checking…' }) as HTMLButtonElement;
    expect(pending.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();

    await act(async () => { settleMembers(members); });

    expect(screen.getByRole('dialog')).toBeTruthy();
    expectNoNativeDialogs();
  });

  it('returns to Delete and shows the error as a toast when the preview fails', async () => {
    getUnsharePreview.mockRejectedValue(new Error('Preview unavailable'));

    await clickDelete();

    expect(deleteButton().disabled).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Preview unavailable');
    expect(disbandGroup).not.toHaveBeenCalled();
    expectNoNativeDialogs();
  });
});

describe('Delete band: the in-app confirmation', () => {
  it('opens a dialog with the preview text and does not delete yet', async () => {
    await clickDelete();

    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain(previewText);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(disbandGroup).not.toHaveBeenCalled();
    expectNoNativeDialogs();
  });

  it('Cancel closes the dialog without deleting', async () => {
    await clickDelete();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(disbandGroup).not.toHaveBeenCalled();
    expect(deleteButton().disabled).toBe(false);
    expectNoNativeDialogs();
  });

  it('Cancel puts focus back on the row\'s Delete even when the browser dropped it from the disabled button', async () => {
    let settleMembers: (m: GroupMember[]) => void = () => {};
    getMembers.mockReturnValue(new Promise<GroupMember[]>((resolve) => { settleMembers = resolve; }));
    render(<GroupsSection />);
    const opener = deleteButton();
    opener.focus();
    fireEvent.click(opener);
    await act(async () => {});
    // Chromium's focus fixup: a focused control that becomes disabled loses
    // focus, so the dialog's own focus-back has nothing of ours to return
    // to. happy-dom keeps focus on a disabled control, so move it off by hand;
    // without the fix the dialog would hand focus back to this other button.
    screen.getByRole('button', { name: 'Copy invite link' }).focus();
    expect(document.activeElement).not.toBe(opener);

    await act(async () => { settleMembers(members); });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(deleteButton());
  });

  it('Escape closes the dialog without deleting', async () => {
    await clickDelete();
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(disbandGroup).not.toHaveBeenCalled();
    expectNoNativeDialogs();
  });

  it('only the dialog confirm deletes, with the group id', async () => {
    await clickDelete();
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await act(async () => {});

    expect(getUnsharePreview).toHaveBeenCalledWith('group-1');
    expect(disbandGroup).toHaveBeenCalledWith('group-1');
    expect(document.body.contains(dialog)).toBe(false);
    expectNoNativeDialogs();
  });

  it('a failed delete stays in the dialog with its message, never alert()', async () => {
    disbandGroup.mockRejectedValue(new Error('Only the owner can delete a band'));
    await clickDelete();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await act(async () => {});

    expect(screen.getByRole('dialog').textContent).toContain('Only the owner can delete a band');
    expectNoNativeDialogs();
  });
});

// #822: a delete that times out may have gone through, so the dialog says the
// list is being refreshed (the context refetches it) and stays usable.
describe('Delete band: a confirm that times out', () => {
  it('shows the timed-out line, enables the confirm again, and leaves the row usable', async () => {
    disbandGroup.mockRejectedValue(Object.assign(new Error('Request timed out'), { mfTimeout: true }));
    await clickDelete();
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Delete' }) as HTMLButtonElement;
    fireEvent.click(confirm);
    await act(async () => {});

    expect(dialog.textContent).toContain(BAND_ACTIONS_COPY.deleteTimedOut);
    expect(dialog.textContent).not.toContain('Request timed out');
    expect(confirm.disabled).toBe(false);
    expect(screen.getByText('Friday Jazz Trio')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Checking…' })).toBeNull();
    expectNoNativeDialogs();
  });
});

// #829: the delete went through server-side though the reply timed out; once
// the refetch drops the band the dialog closes instead of sitting over it.
describe('Delete band: the band is gone after a timed-out confirm', () => {
  it('closes the dialog and says "Band deleted" when the refetch drops the band', async () => {
    disbandGroup.mockRejectedValue(Object.assign(new Error('Request timed out'), { mfTimeout: true }));
    ctx.refreshing = false;
    const view = render(<GroupsSection />);
    fireEvent.click(deleteButton());
    await act(async () => {});
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await act(async () => {});
    expect(screen.getByRole('dialog').textContent).toContain(BAND_ACTIONS_COPY.deleteTimedOut);

    // Refetch under way: the band is still listed, the dialog stays.
    ctx.refreshing = true;
    view.rerender(<GroupsSection />);
    expect(screen.getByRole('dialog')).toBeTruthy();

    // Refetch lands without the band.
    ctx.groups = [];
    ctx.refreshing = false;
    view.rerender(<GroupsSection />);
    await act(async () => {});

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain(BAND_ACTIONS_COPY.deleted);
    expectNoNativeDialogs();
  });
});

describe('Delete band: no false "Band deleted" (#829)', () => {
  it('a partial refetch that omits the band keeps the dialog and shows no toast', async () => {
    disbandGroup.mockRejectedValue(Object.assign(new Error('Request timed out'), { mfTimeout: true }));
    const view = render(<GroupsSection />);
    fireEvent.click(deleteButton());
    await act(async () => {});
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await act(async () => {});

    ctx.groups = [];
    ctx.error = "Some bands couldn't be loaded. 0 of 1 are shown.";
    view.rerender(<GroupsSection />);
    await act(async () => {});

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByText(BAND_ACTIONS_COPY.deleted)).toBeNull();
  });

  it('a normal successful delete closes the dialog without a "Band deleted" toast', async () => {
    await clickDelete();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await act(async () => {});

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(BAND_ACTIONS_COPY.deleted)).toBeNull();
  });
});

describe('Leave band: progress while the member check runs', () => {
  it('the armed Leave reads "Checking…" and is disabled until getMembers settles', async () => {
    ctx.groups = [{ ...group, ownerId: 'member-2' }];
    let settleMembers: (m: GroupMember[]) => void = () => {};
    getMembers.mockReturnValue(new Promise<GroupMember[]>((resolve) => { settleMembers = resolve; }));
    render(<GroupsSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Leave band' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await act(async () => {});

    expect((screen.getByRole('button', { name: 'Checking…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(leaveGroup).not.toHaveBeenCalled();

    await act(async () => { settleMembers(members); });

    expect(leaveGroup).toHaveBeenCalledWith('group-1');
    expectNoNativeDialogs();
  });

  it('stays "Checking…" and disabled through the leave itself, so a second tap cannot leave twice', async () => {
    ctx.groups = [{ ...group, ownerId: 'member-2' }];
    let settleLeave: () => void = () => {};
    leaveGroup.mockReturnValue(new Promise<void>((resolve) => { settleLeave = resolve; }));
    render(<GroupsSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Leave band' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await act(async () => {});

    expect(leaveGroup).toHaveBeenCalledTimes(1);
    const pending = screen.getByRole('button', { name: 'Checking…' }) as HTMLButtonElement;
    expect(pending.disabled).toBe(true);
    fireEvent.click(pending);
    await act(async () => {});
    expect(leaveGroup).toHaveBeenCalledTimes(1);

    await act(async () => { settleLeave(); });
    expect(screen.queryByRole('button', { name: 'Checking…' })).toBeNull();
  });

  it('a blocked leave shows the reason as a toast and disarms, never alert()', async () => {
    render(<GroupsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Leave band' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await act(async () => {});

    expect(leaveGroup).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/owner/i);
    expect(screen.getByRole('button', { name: 'Leave band' })).toBeTruthy();
    expectNoNativeDialogs();
  });
});
