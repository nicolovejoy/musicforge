// @vitest-environment happy-dom
/**
 * SetlistContext's subscribe effect (review item 8).
 *
 * `userGroupIdsKey` exists specifically so a profile write that doesn't touch
 * `groups` (display name, a toggle, anything) doesn't re-open the setlists
 * subscription — but the effect's dep array used to list BOTH the key AND the
 * raw `userGroupIds` array, and the array has a fresh identity on every
 * profile snapshot regardless of content. That defeated the key entirely:
 * these specs pin that the effect only re-runs when the key actually changes,
 * and that it waits for the profile to finish loading before opening the
 * subscription at all (rather than opening once with no groups and
 * immediately re-opening once the profile arrives).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';

const h = vi.hoisted(() => ({
  user: null as { uid: string } | null,
  profile: null as { groups?: string[] } | null,
  profileLoading: false,
  subscribeCalls: [] as Array<{ uid: string; groupIds?: string[] }>,
  onErrors: [] as Array<((err: unknown, slice: 'owned' | 'group' | 'user') => void) | undefined>,
  unsubscribes: 0,
}));

vi.mock('./AuthContext', () => ({
  useAuth: () => ({ user: h.user }),
}));

vi.mock('./UserProfileContext', () => ({
  useUserProfile: () => ({ profile: h.profile, loading: h.profileLoading }),
}));

vi.mock('@/e2e/seam', () => ({ IS_E2E: false, e2eProfile: null }));

vi.mock('@/services/setlistFirestoreService', () => ({
  subscribeToSetlists: (
    callback: (list: Setlist[]) => void,
    uid: string,
    groupIds?: string[],
    onError?: (err: unknown, slice: 'owned' | 'group' | 'user') => void
  ) => {
    h.subscribeCalls.push({ uid, groupIds });
    h.onErrors.push(onError);
    callback([]);
    return () => {
      h.unsubscribes += 1;
    };
  },
  subscribeToSetlist: vi.fn(() => () => {}),
  createSetlist: vi.fn(),
  updateSetlist: vi.fn(),
  deleteSetlist: vi.fn(),
  addItem: vi.fn(),
  removeItem: vi.fn(),
  reorderItems: vi.fn(),
  updateItem: vi.fn(),
  updateItemNotes: vi.fn(),
  copySetlist: vi.fn(),
  importSetlist: vi.fn(),
}));

import { SetlistProvider, useSetlists } from './SetlistContext';

function Probe() {
  const { loading, subscriptionError } = useSetlists();
  return (
    <>
      <div data-testid="probe">{loading ? 'loading' : 'ready'}</div>
      <div data-testid="error">{subscriptionError ?? ''}</div>
    </>
  );
}

function mount() {
  return render(
    <SetlistProvider>
      <Probe />
    </SetlistProvider>
  );
}

beforeEach(() => {
  h.user = { uid: 'u1' };
  h.profile = null;
  h.profileLoading = false;
  h.subscribeCalls = [];
  h.onErrors = [];
  h.unsubscribes = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('SetlistProvider subscribe effect', () => {
  it('does not re-subscribe when the profile object changes identity but groups stay the same', () => {
    h.profile = { groups: ['g1', 'g2'] };
    const { rerender } = mount();
    expect(h.subscribeCalls).toHaveLength(1);
    expect(h.subscribeCalls[0]).toEqual({ uid: 'u1', groupIds: ['g1', 'g2'] });

    // A fresh profile object — as a Firestore snapshot always is — but the
    // SAME groups. This is the touch-only-write case the key exists for.
    h.profile = { groups: ['g2', 'g1'] };
    rerender(
      <SetlistProvider>
        <Probe />
      </SetlistProvider>
    );

    expect(h.subscribeCalls).toHaveLength(1); // MUTATION GUARD: no re-subscribe
    expect(h.unsubscribes).toBe(0);
  });

  it('re-subscribes when the groups actually change', () => {
    h.profile = { groups: ['g1'] };
    const { rerender } = mount();
    expect(h.subscribeCalls).toHaveLength(1);

    h.profile = { groups: ['g1', 'g2'] };
    rerender(
      <SetlistProvider>
        <Probe />
      </SetlistProvider>
    );

    expect(h.subscribeCalls).toHaveLength(2);
    expect(h.subscribeCalls[1].groupIds).toEqual(['g1', 'g2']);
    expect(h.unsubscribes).toBe(1); // the first listener was torn down
  });

  it('waits for the profile to finish loading before opening the subscription', () => {
    h.profileLoading = true;
    h.profile = null;
    const { rerender } = mount();

    // Groups aren't known yet — must not subscribe with an empty/partial list.
    expect(h.subscribeCalls).toHaveLength(0);
    expect(screen.getByTestId('probe').textContent).toBe('loading');

    h.profileLoading = false;
    h.profile = { groups: ['g1'] };
    rerender(
      <SetlistProvider>
        <Probe />
      </SetlistProvider>
    );

    expect(h.subscribeCalls).toHaveLength(1);
    expect(h.subscribeCalls[0].groupIds).toEqual(['g1']);
  });
});

describe('SetlistProvider subscriptionError (review item 2)', () => {
  it('is null until a listener fails, then surfaces a message and stops loading', () => {
    h.profile = { groups: ['g1'] };
    mount();
    expect(screen.getByTestId('error').textContent).toBe('');
    expect(typeof h.onErrors[0]).toBe('function'); // the provider wires onError

    act(() => {
      h.onErrors[0]!(new Error('failed-precondition'), 'group');
    });

    expect(screen.getByTestId('error').textContent).toMatch(/couldn't be loaded/);
    expect(screen.getByTestId('probe').textContent).toBe('ready');
  });

  it('is cleared when a fresh subscription opens (groups change)', () => {
    h.profile = { groups: ['g1'] };
    const { rerender } = mount();
    act(() => {
      h.onErrors[0]!(new Error('permission-denied'), 'group');
    });
    expect(screen.getByTestId('error').textContent).not.toBe('');

    h.profile = { groups: ['g2'] };
    rerender(
      <SetlistProvider>
        <Probe />
      </SetlistProvider>
    );

    expect(h.subscribeCalls).toHaveLength(2);
    expect(screen.getByTestId('error').textContent).toBe('');
  });
});
