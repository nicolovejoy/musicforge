// @vitest-environment happy-dom
//
// Duplicate on the Setlists page (spec 2026-11-05-copy-confirm-dialog-design.md):
// every row, owned or shared, has Duplicate; a tap opens a confirm dialog;
// Rename and Delete stay owner-only.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen, waitFor, within } from '@testing-library/react';
import { SetlistManager } from './SetlistManager';
import { __resetDialogStack } from '@/utils/dialogStack';

const state = vi.hoisted(() => ({ duplicateSetlist: vi.fn() }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [
      { id: 'sl-1', name: 'Friday Gig', ownerId: 'u1', items: [], createdAt: new Date(), updatedAt: new Date() },
      {
        id: 'sl-3',
        name: 'Band Book',
        ownerId: 'u2',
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
    duplicateSetlist: state.duplicateSetlist,
    importSetlist: vi.fn(),
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null, mutate: vi.fn() }) }));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [], loaded: true }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));

afterEach(() => {
  cleanup();
  __resetDialogStack();
  vi.restoreAllMocks();
  state.duplicateSetlist.mockReset();
});

const OWNED_BODY = 'A new setlist, "Friday Gig (Copy)", appears under Mine with the same songs and keys.';
const SHARED_BODY =
  'A new setlist, "Band Book (Copy)", appears under Mine with the same songs and keys. It belongs to you; Band Book is not changed.';

function setup() {
  render(<SetlistManager onSelectSetlist={vi.fn()} shelf={[]} shelfReady />);
}

function section(heading: 'Mine' | 'Shared with me') {
  return within(screen.getByRole('heading', { name: heading }).closest('section') as HTMLElement);
}

describe('SetlistManager Duplicate', () => {
  it('a shared row shows Duplicate and not Rename or Delete', () => {
    setup();
    const shared = section('Shared with me');
    const duplicate = shared.getByRole('button', { name: 'Duplicate setlist' });
    expect(duplicate.getAttribute('title')).toBe('Duplicate');
    expect(shared.queryByRole('button', { name: 'Rename setlist' })).toBeNull();
    expect(shared.queryByRole('button', { name: 'Delete setlist' })).toBeNull();

    // The owned row keeps all three.
    const mine = section('Mine');
    expect(mine.getByRole('button', { name: 'Rename setlist' })).toBeTruthy();
    expect(mine.getByRole('button', { name: 'Duplicate setlist' })).toBeTruthy();
    expect(mine.getByRole('button', { name: 'Delete setlist' })).toBeTruthy();
  });

  it('tapping Duplicate on a shared row opens the dialog with the shared body and duplicates nothing', () => {
    setup();
    fireEvent.click(section('Shared with me').getByRole('button', { name: 'Duplicate setlist' }));

    const dialog = screen.getByRole('dialog', { name: 'Duplicate Band Book?' });
    expect(dialog.textContent).toContain(SHARED_BODY);
    expect(within(dialog).getByRole('button', { name: 'Duplicate' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(state.duplicateSetlist).not.toHaveBeenCalled();
  });

  it('confirm calls duplicateSetlist once with the id, even on a double click, then closes', async () => {
    state.duplicateSetlist.mockResolvedValue('sl-copy');
    setup();
    fireEvent.click(section('Shared with me').getByRole('button', { name: 'Duplicate setlist' }));
    const dialog = screen.getByRole('dialog', { name: 'Duplicate Band Book?' });
    const confirm = within(dialog).getByRole('button', { name: 'Duplicate' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Duplicate Band Book?' })).toBeNull());
    expect(state.duplicateSetlist).toHaveBeenCalledTimes(1);
    expect(state.duplicateSetlist).toHaveBeenCalledWith('sl-3');
  });

  it('Cancel closes the dialog and calls nothing', () => {
    setup();
    fireEvent.click(section('Shared with me').getByRole('button', { name: 'Duplicate setlist' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state.duplicateSetlist).not.toHaveBeenCalled();
  });

  it('Escape closes the dialog and calls nothing', () => {
    setup();
    fireEvent.click(section('Mine').getByRole('button', { name: 'Duplicate setlist' }));
    expect(screen.getByRole('dialog', { name: 'Duplicate Friday Gig?' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state.duplicateSetlist).not.toHaveBeenCalled();
  });

  it("an owned row's dialog uses the owned body", () => {
    setup();
    fireEvent.click(section('Mine').getByRole('button', { name: 'Duplicate setlist' }));

    const dialog = screen.getByRole('dialog', { name: 'Duplicate Friday Gig?' });
    expect(dialog.textContent).toContain(OWNED_BODY);
    expect(dialog.textContent).not.toContain('It belongs to you');
  });

  it('a failed duplicate keeps the dialog open with the failure sentence', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.duplicateSetlist.mockRejectedValue(new Error('offline'));
    setup();
    fireEvent.click(section('Mine').getByRole('button', { name: 'Duplicate setlist' }));
    const dialog = screen.getByRole('dialog', { name: 'Duplicate Friday Gig?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Duplicate' }));

    await waitFor(() =>
      expect(dialog.textContent).toContain("Couldn't copy the setlist. Check your connection and try again."),
    );
    expect(screen.getByRole('dialog', { name: 'Duplicate Friday Gig?' })).toBeTruthy();
  });
});
