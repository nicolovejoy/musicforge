// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { GroupsSection } from './GroupsSection';
import type { Group } from '@/types/group';

/**
 * B14 review round, item 5: the earlier tests only asserted the context's
 * own state (GroupsContext.partialLoad.test.tsx) or the service's return
 * value (groupService.userGroups.test.ts) — neither renders GroupsSection,
 * so nothing caught the CRITICAL bug: a total load failure rendered the
 * exact same "You're not in any bands yet" panel, with its live Create/Join
 * buttons, as a genuinely empty account.
 *
 * These render the real component against a mocked context in each state
 * groupsSectionView can produce, and assert what the user actually sees.
 */

const groupsCtx = vi.hoisted(() => ({
  value: {
    groups: [] as Group[],
    loading: false,
    refreshing: false,
    loaded: true,
    error: null as string | null,
    refreshGroups: vi.fn(),
    createGroup: vi.fn(),
    joinGroup: vi.fn(),
    leaveGroup: vi.fn(),
    disbandGroup: vi.fn(),
    evictMember: vi.fn(),
    transferOwnership: vi.fn(),
    getMembers: vi.fn(async () => []),
    getUnsharePreview: vi.fn(async () => ({ count: 0, setlists: [] })),
  },
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => groupsCtx.value,
}));

// GroupsSection reads useAuth() (isBandOwner/leaveBlockedReason gating) —
// without this mock, AuthContext reaches ../firebase and throws
// auth/invalid-api-key under vitest with no real config. Same fix as the
// sibling GroupsSection.joinFailure/.dialogChrome tests.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map<string, string>()),
}));

const group = (id: string, name: string): Group => ({
  id,
  name,
  code: `code-${id}`,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

afterEach(() => {
  cleanup();
  groupsCtx.value.refreshGroups.mockReset();
});

describe('GroupsSection renders per load state', () => {
  it('first load: the loading skeleton, no list and no empty state', () => {
    groupsCtx.value = {
      ...groupsCtx.value,
      groups: [],
      loading: true,
      refreshing: false,
      loaded: false,
      error: null,
    };

    const { container } = render(<GroupsSection />);

    expect(container.querySelector('.animate-pulse')).not.toBeNull();
    expect(screen.queryByText(/not in any bands/i)).toBeNull();
    expect(screen.queryByText('Updating…')).toBeNull();
  });

  // #818 ruling 3: a refresh of a loaded list (after a disband, a join, a
  // leave) keeps the list on screen with a quiet "Updating…" line; it never
  // swaps to the skeleton or the empty state.
  it('refresh of a loaded list: the list stays, with an Updating line, no skeleton, no empty state', () => {
    groupsCtx.value = {
      ...groupsCtx.value,
      groups: [group('a', 'Friday Jazz Trio'), group('b', 'Saturday Swing')],
      loading: false,
      refreshing: true,
      loaded: true,
      error: null,
    };

    const { container } = render(<GroupsSection />);

    expect(screen.getByText('Friday Jazz Trio')).toBeTruthy();
    expect(screen.getByText('Saturday Swing')).toBeTruthy();
    expect(screen.getByText('Updating…')).toBeTruthy();
    expect(container.querySelector('.animate-pulse')).toBeNull();
    expect(screen.queryByText(/not in any bands/i)).toBeNull();
  });

  it('a loaded list that is not refreshing shows no Updating line', () => {
    groupsCtx.value = {
      ...groupsCtx.value,
      groups: [group('a', 'Friday Jazz Trio')],
      loading: false,
      refreshing: false,
      loaded: true,
      error: null,
    };

    render(<GroupsSection />);

    expect(screen.queryByText('Updating…')).toBeNull();
  });

  it('total failure with nothing previously loaded: no false empty state, no Create Band, offers Retry', () => {
    groupsCtx.value = {
      ...groupsCtx.value,
      groups: [],
      loading: false,
      loaded: false,
      error: 'Failed to load bands',
    };

    render(<GroupsSection />);

    expect(screen.queryByText(/not in any bands/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create Band' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Join Band' })).toBeNull();
    expect(screen.getByText('Failed to load bands')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('total failure with a previously loaded list: the stale list survives, not the empty state', () => {
    groupsCtx.value = {
      ...groupsCtx.value,
      groups: [group('a', 'Friday Jazz Trio')],
      loading: false,
      loaded: true,
      error: 'Failed to load bands',
    };

    render(<GroupsSection />);

    expect(screen.queryByText(/not in any bands/i)).toBeNull();
    expect(screen.getByText('Friday Jazz Trio')).toBeTruthy();
    expect(screen.getByText('Failed to load bands')).toBeTruthy();
  });

  it('partial failure: shows the notice above the groups that did load', () => {
    groupsCtx.value = {
      ...groupsCtx.value,
      groups: [group('a', 'Friday Jazz Trio')],
      loading: false,
      loaded: true,
      error: "Some bands couldn't be loaded. 1 of 2 are shown.",
    };

    render(<GroupsSection />);

    expect(screen.getByText("Some bands couldn't be loaded. 1 of 2 are shown.")).toBeTruthy();
    expect(screen.getByText('Friday Jazz Trio')).toBeTruthy();
    expect(screen.queryByText(/not in any bands/i)).toBeNull();
  });

  it('genuinely loaded and empty: shows the empty state with Create/Join, no error notice', () => {
    groupsCtx.value = {
      ...groupsCtx.value,
      groups: [],
      loading: false,
      loaded: true,
      error: null,
    };

    render(<GroupsSection />);

    expect(screen.getByText("You're not in any bands yet")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create Band' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Join Band' })).toBeTruthy();
  });

  it('loaded with groups and no error: plain list, no notice', () => {
    groupsCtx.value = {
      ...groupsCtx.value,
      groups: [group('a', 'Friday Jazz Trio'), group('b', 'Saturday Swing')],
      loading: false,
      loaded: true,
      error: null,
    };

    render(<GroupsSection />);

    expect(screen.getByText('Friday Jazz Trio')).toBeTruthy();
    expect(screen.getByText('Saturday Swing')).toBeTruthy();
    expect(screen.queryByText(/couldn't be loaded/i)).toBeNull();
    expect(screen.queryByText(/not in any bands/i)).toBeNull();
  });
});
