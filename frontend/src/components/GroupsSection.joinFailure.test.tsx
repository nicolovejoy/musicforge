// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { GroupsSection } from './GroupsSection';
import { GroupLookupFailedError } from '@/services/groupLookupLogic';
import { JoinUnconfirmedError, GROUP_JOIN_UNCONFIRMED_MESSAGE } from '@/services/groupJoinLogic';
import { ALREADY_MEMBER_ERROR } from '@/services/bandApiError';
import type { Group } from '@/types/group';

/**
 * The typed-code half of the join flow (Settings → Bands → Join Band). It
 * reaches the same `getGroupByCode` as the QR landing, so it inherits the
 * same hang — and the same treatment: the button comes back, the reason is
 * on screen, and "no such code" does not read as "try again".
 */

const joinGroup = vi.fn<(code: string) => Promise<Group>>();

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({
    groups: [],
    loading: false,
    loaded: true,
    error: null,
    refreshGroups: vi.fn(),
    createGroup: vi.fn(),
    joinGroup,
    leaveGroup: vi.fn(),
    disbandGroup: vi.fn(),
    evictMember: vi.fn(),
    transferOwnership: vi.fn(),
    getMembers: vi.fn(),
    getUnsharePreview: vi.fn(),
  }),
}));

// GroupsSection reads useAuth() (isBandOwner/leaveBlockedReason gating) —
// without this mock, AuthContext reaches ../firebase and throws
// auth/invalid-api-key under vitest with no real config.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map<string, string>()),
}));

function openJoinModal() {
  render(<GroupsSection />);
  fireEvent.click(screen.getByRole('button', { name: 'Join Band' }));
  fireEvent.change(screen.getByPlaceholderText(/e.g., SWING/i), {
    target: { value: 'blue-tale-voicing' },
  });
}

async function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'Join' }));
  await act(async () => {});
}

beforeEach(() => {
  joinGroup.mockReset();
});

afterEach(cleanup);

describe('Join Band by typed code', () => {
  it('explains an unreachable server and leaves the button ready to try again', async () => {
    joinGroup.mockRejectedValue(new GroupLookupFailedError('timeout', 2, undefined));

    openJoinModal();
    await submit();

    expect(screen.getByText(/check your connection/i)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Join' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    joinGroup.mockResolvedValue({
      id: 'g1',
      name: 'Friday Band',
      code: 'blue-tale-voicing',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await submit();
    expect(joinGroup).toHaveBeenCalledTimes(2);
  });

  it('keeps an unknown code distinct from a network failure', async () => {
    joinGroup.mockRejectedValue(new Error('Band not found'));

    openJoinModal();
    await submit();

    expect(screen.getByText('Band not found')).toBeTruthy();
    expect(screen.queryByText(/check your connection/i)).toBeNull();
  });

  // #339: the join POST is bounded and a timeout is checked against the member
  // doc in groupService; these pin what the person sees for each verdict.
  it.each(['unknown', 'not-joined'] as const)(
    'says the join could not be confirmed (%s) and leaves Join ready for a retry',
    async (state) => {
      joinGroup.mockRejectedValue(new JoinUnconfirmedError(state));

      openJoinModal();
      await submit();

      expect(screen.getByText(GROUP_JOIN_UNCONFIRMED_MESSAGE)).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Join' }) as HTMLButtonElement).disabled).toBe(false);
    },
  );

  it('shows Joining... while the join is out, then restores the button when it fails', async () => {
    let rejectJoin: (e: Error) => void = () => {};
    joinGroup.mockImplementation(() => new Promise((_res, rej) => { rejectJoin = rej; }));

    openJoinModal();
    await submit();
    expect((screen.getByRole('button', { name: 'Joining...' }) as HTMLButtonElement).disabled).toBe(true);

    rejectJoin(new JoinUnconfirmedError('unknown'));
    await act(async () => {});
    expect((screen.getByRole('button', { name: 'Join' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('closes the modal when a timed-out join turns out to have landed', async () => {
    joinGroup.mockResolvedValue({ id: 'g1', name: 'Friday Band', code: 'blue-tale-voicing', createdAt: new Date(), updatedAt: new Date() });

    openJoinModal();
    await submit();

    expect(screen.queryByPlaceholderText(/e.g., SWING/i)).toBeNull();
  });

  it('treats 409 already-a-member on retry as success, not an error', async () => {
    joinGroup.mockRejectedValue(new Error(ALREADY_MEMBER_ERROR));

    openJoinModal();
    await submit();

    expect(screen.queryByPlaceholderText(/e.g., SWING/i)).toBeNull();
    expect(screen.queryByText(ALREADY_MEMBER_ERROR)).toBeNull();
  });
});
