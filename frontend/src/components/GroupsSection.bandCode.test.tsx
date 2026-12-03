// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupsSection } from './GroupsSection';
import type { Group } from '@/types/group';

/**
 * #420: Settings → Bands shows a band's code from one display constant
 * (uppercase), while what the invite and the join link carry stays the
 * lowercase code the backend stores and matches.
 */

const existing: Group = {
  id: 'group-1',
  name: 'Swing Kings',
  code: 'swing',
  ownerId: 'u1',
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
const created: Group = {
  id: 'group-2',
  name: 'Smoke Swing',
  code: 'smoke',
  ownerId: 'u1',
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
const createGroup = vi.fn(async () => created);

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({
    groups: [existing],
    loading: false,
    loaded: true,
    error: null,
    refreshGroups: vi.fn(),
    createGroup,
    joinGroup: vi.fn(),
    leaveGroup: vi.fn(),
    disbandGroup: vi.fn(),
    evictMember: vi.fn(),
    transferOwnership: vi.fn(),
    getMembers: vi.fn(async () => []),
    getUnsharePreview: vi.fn(),
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map<string, string>()),
}));

const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('band codes in Settings → Bands (#420)', () => {
  it('shows a band row code uppercase and copies the lowercase code', () => {
    render(<GroupsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'SWING' }));
    expect(screen.queryByText('swing')).toBeNull();
    expect(writeText).toHaveBeenCalledWith('swing');
  });

  it('copies an invite whose Code line and link both carry the lowercase code', () => {
    render(<GroupsSection />);
    fireEvent.click(screen.getByTitle('Copy invite link'));
    expect(writeText).toHaveBeenCalledTimes(1);
    const text = writeText.mock.calls[0][0];
    expect(text).toContain('Code: swing\n');
    expect(text).toContain(`${window.location.origin}/join/swing`);
    expect(text).not.toContain('SWING');
  });

  it('shows the created band code uppercase on the Band Created panel', async () => {
    render(<GroupsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Create Band' }));
    fireEvent.change(screen.getByPlaceholderText(/Friday Jazz Trio/), { target: { value: 'Smoke Swing' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    });
    expect(createGroup).toHaveBeenCalledWith('Smoke Swing');
    const code = screen.getByRole('button', { name: 'SMOKE' });
    fireEvent.click(code);
    expect(writeText).toHaveBeenCalledWith('smoke');
  });
});

/**
 * #1094: tapping a band's code says "Copied!" for two seconds, visibly (a
 * tooltip does not show on touch), and only once the write has resolved.
 */
describe('copying a band code says Copied! (#1094)', () => {
  const tap = async (el: HTMLElement) => {
    await act(async () => { fireEvent.click(el); });
  };

  it('on the band row: Copied! shows, then goes after two seconds', async () => {
    vi.useFakeTimers();
    render(<GroupsSection />);
    expect(screen.queryByText('Copied!')).toBeNull();
    await tap(screen.getByRole('button', { name: 'SWING' }));
    expect(screen.getByText('Copied!')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(1999); });
    expect(screen.getByText('Copied!')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(screen.queryByText('Copied!')).toBeNull();
    expect(screen.getByRole('button', { name: 'SWING' })).toBeTruthy();
  });

  it('on the band row: no Copied! when the clipboard refuses the write', async () => {
    writeText.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    render(<GroupsSection />);
    await tap(screen.getByRole('button', { name: 'SWING' }));
    expect(screen.queryByText('Copied!')).toBeNull();
    expect(screen.getByRole('button', { name: 'SWING' })).toBeTruthy();
  });

  it('on the Band Created dialog: the line "Click to copy" itself becomes Copied!', async () => {
    vi.useFakeTimers();
    render(<GroupsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Create Band' }));
    fireEvent.change(screen.getByPlaceholderText(/Friday Jazz Trio/), { target: { value: 'Smoke Swing' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    });
    expect(screen.getByText('Click to copy')).toBeTruthy();
    await tap(screen.getByRole('button', { name: 'SMOKE' }));
    expect(screen.getByText('Copied!')).toBeTruthy();
    expect(screen.queryByText('Click to copy')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(screen.queryByText('Copied!')).toBeNull();
    expect(screen.getByText('Click to copy')).toBeTruthy();
  });

  it('on the Band Created dialog: the line stays "Click to copy" when the write is refused', async () => {
    writeText.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    render(<GroupsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Create Band' }));
    fireEvent.change(screen.getByPlaceholderText(/Friday Jazz Trio/), { target: { value: 'Smoke Swing' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    });
    await tap(screen.getByRole('button', { name: 'SMOKE' }));
    expect(screen.queryByText('Copied!')).toBeNull();
    expect(screen.getByText('Click to copy')).toBeTruthy();
  });

  it('Copy invite link: its tooltip reads Copied! only when the write resolved', async () => {
    writeText.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    render(<GroupsSection />);
    await tap(screen.getByTitle('Copy invite link'));
    expect(screen.getByTitle('Copy invite link')).toBeTruthy();
    await tap(screen.getByTitle('Copy invite link'));
    expect(screen.getByTitle('Copied!')).toBeTruthy();
  });

  it('in the members view: Copied! shows, then goes after two seconds', async () => {
    vi.useFakeTimers();
    render(<GroupsSection />);
    await tap(screen.getByRole('button', { name: 'View members' }));
    // The row's own code button and the members view's are both named SWING.
    const [, membersCode] = screen.getAllByRole('button', { name: 'SWING' });
    await tap(membersCode);
    expect(writeText).toHaveBeenCalledWith('swing');
    expect(screen.getByText('Copied!')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(screen.queryByText('Copied!')).toBeNull();
  });
});
