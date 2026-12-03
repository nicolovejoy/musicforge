// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { BandsSheet } from './BandsSheet';

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({
    groups: [{ id: 'g1', name: 'Swing Band', code: 'ABC123', ownerId: 'u1' }],
    loading: false,
    loaded: true,
    error: null,
    createGroup: vi.fn(),
    joinGroup: vi.fn(),
    leaveGroup: vi.fn(),
    disbandGroup: vi.fn(),
    evictMember: vi.fn(),
    transferOwnership: vi.fn(),
    getMembers: vi.fn(),
    getUnsharePreview: vi.fn(),
    setLastUsedGroup: vi.fn(),
    refreshGroups: vi.fn(),
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
// GroupsSection imports this directly (handleViewMembers), and it in turn
// imports ../firebase, which throws auth/invalid-api-key under vitest with no
// real Firebase config. Same fix as the sibling GroupsSection.joinFailure test.
vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map<string, string>()),
}));

afterEach(cleanup);

describe('BandsSheet', () => {
  it('is titled "Bands" exactly once — GroupsSection\'s own heading is suppressed', () => {
    render(<BandsSheet onClose={() => {}} />);
    expect(screen.getAllByText('Bands').length).toBe(1);
  });

  it('renders the band list', () => {
    render(<BandsSheet onClose={() => {}} />);
    expect(screen.getByText('Swing Band')).toBeTruthy();
  });
});
