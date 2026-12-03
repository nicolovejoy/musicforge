// @vitest-environment happy-dom
//
// #334: the "Join or create a band first" banner was gated on
// `groups.length === 0`, which is also true for the whole first-sync window —
// so a camper's first sign-in on a new device flashed the empty-state
// guidance while their bands were still loading. These tests pin the three
// states apart and pin the Settings link the banner never had.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { SetlistManager } from './SetlistManager';
import type { Group } from '@/types/group';

const groupsState = vi.hoisted(() => ({
  groups: [] as Group[],
  loaded: false,
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
    loading: false,
    createSetlist: vi.fn(),
    updateSetlist: vi.fn(),
    deleteSetlist: vi.fn(),
    duplicateSetlist: vi.fn(),
    importSetlist: vi.fn(),
  }),
}));

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null, mutate: vi.fn() }) }));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: groupsState.groups, loaded: groupsState.loaded }),
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: null }),
}));

function makeGroup(id: string): Group {
  return { id, name: `Band ${id}`, code: `code-${id}`, createdAt: new Date(), updatedAt: new Date() };
}

function renderManager() {
  return render(<SetlistManager onSelectSetlist={vi.fn()} shelf={[]} shelfReady />);
}

afterEach(() => {
  cleanup();
  groupsState.groups = [];
  groupsState.loaded = false;
});

describe('SetlistManager band banner (#334)', () => {
  it('offers person-owned creation while the groups snapshot is unresolved', () => {
    groupsState.loaded = false;
    groupsState.groups = [];
    renderManager();

    expect(screen.queryByRole('button', { name: /create new setlist/i })).toBeTruthy();
  });

  it('offers person-owned creation with no groups', () => {
    groupsState.loaded = true;
    groupsState.groups = [];
    renderManager();

    expect(screen.queryByText('Join or create a band first')).toBeNull();
    expect(screen.getByRole('button', { name: /create new setlist/i })).toBeTruthy();
  });

  it('hides the banner and offers creation when the user has bands', () => {
    groupsState.loaded = true;
    groupsState.groups = [makeGroup('g1')];
    renderManager();

    expect(screen.queryByText('Join or create a band first')).toBeNull();
    expect(screen.getByRole('button', { name: /create new setlist/i })).toBeTruthy();
  });

  it('does not link creation to group settings', () => {
    groupsState.loaded = true;
    groupsState.groups = [];
    renderManager();

    expect(screen.queryByRole('link')).toBeNull();
  });
});
