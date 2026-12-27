// @vitest-environment happy-dom
//
// A long setlist name on the Setlists page must not run into the row below:
// the name is cut with an ellipsis (and carries its full text in a title),
// the date stays whole while it fits, and the "Shared with" badge gives up its
// text first (the date is cut only when even a fully cut badge leaves no room).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, within } from '@testing-library/react';
import { SetlistManager } from './SetlistManager';
import { __resetDialogStack } from '@/utils/dialogStack';

const NAME = 'Piano House Party final or nearly so';
const GROUP = 'The Thursday Night Rhythm Section';

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [
      {
        id: 'sl-1',
        name: NAME,
        ownerId: 'u1',
        shares: [{ kind: 'group', id: 'g1' }],
        items: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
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
  useGroups: () => ({ groups: [{ id: 'g1', name: GROUP }], loaded: true }),
}));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

function setup() {
  render(<SetlistManager onSelectSetlist={vi.fn()} shelf={[]} shelfReady />);
  const mine = within(screen.getByRole('heading', { name: 'Mine' }).closest('section') as HTMLElement);
  return mine;
}

describe('SetlistManager row overflow', () => {
  it('cuts a long name with an ellipsis and keeps the full name in a title', () => {
    const mine = setup();
    const name = mine.getByText(NAME);
    expect(name.classList.contains('truncate')).toBe(true);
    expect(name.getAttribute('title')).toBe(NAME);
  });

  it('lets the button that holds the name shrink below its content', () => {
    const mine = setup();
    const button = mine.getByText(NAME).closest('button') as HTMLElement;
    expect(button.classList.contains('min-w-0')).toBe(true);
  });

  it('keeps the date on one line, cut only as a last resort', () => {
    const mine = setup();
    const date = mine.getByText(/^Updated /);
    expect(date.classList.contains('truncate')).toBe(true);
    expect(date.classList.contains('min-w-0')).toBe(true);
    expect(date.classList.contains('shrink-0')).toBe(false);
  });

  it('makes the badge give way before the date does', () => {
    const mine = setup();
    const badge = mine.getByText(`Shared with ${GROUP}`).parentElement as HTMLElement;
    expect(badge.classList.contains('shrink-[999]')).toBe(true);
  });

  it('cuts the badge text, not the badge', () => {
    const mine = setup();
    const text = mine.getByText(`Shared with ${GROUP}`);
    expect(text.tagName).toBe('SPAN');
    expect(text.classList.contains('truncate')).toBe(true);
    const badge = text.parentElement as HTMLElement;
    expect(badge.className).toContain('border');
    expect(badge.classList.contains('min-w-0')).toBe(true);
  });
});
