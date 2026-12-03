// @vitest-environment happy-dom
//
// #548: a failed create on the Setlists page used to be console.error only —
// the form sat there with nothing said. The failure now shows inline, in the
// create panel, as a sentence.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import { SetlistManager } from './SetlistManager';

const setlistsState = vi.hoisted(() => ({ createSetlist: vi.fn() }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
    loading: false,
    createSetlist: setlistsState.createSetlist,
    updateSetlist: vi.fn(),
    deleteSetlist: vi.fn(),
    duplicateSetlist: vi.fn(),
    importSetlist: vi.fn(),
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null, mutate: vi.fn() }) }));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [], loaded: true }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setlistsState.createSetlist.mockReset();
});

function startCreate(name: string) {
  const onSelectSetlist = vi.fn();
  const { container } = render(<SetlistManager onSelectSetlist={onSelectSetlist} shelf={[]} shelfReady />);
  fireEvent.click(screen.getByRole('button', { name: /create new setlist/i }));
  const input = screen.getByLabelText('New setlist') as HTMLInputElement;
  fireEvent.change(input, { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Create' }));
  return { container, input, onSelectSetlist };
}

describe('SetlistManager create failure (#548)', () => {
  it('shows a permission-denied create inline and keeps the form open with the name', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setlistsState.createSetlist.mockRejectedValue({ code: 'permission-denied' });
    const { input, onSelectSetlist } = startCreate('Friday Gig');

    expect((await screen.findByRole('alert')).textContent)
      .toBe("Couldn't create the setlist right now. Reload the page and try again.");
    expect(input.value).toBe('Friday Gig');
    expect(onSelectSetlist).not.toHaveBeenCalled();
  });

  it('shows any other failure as a retry sentence', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setlistsState.createSetlist.mockRejectedValue(new Error('offline'));
    startCreate('Friday Gig');

    expect((await screen.findByRole('alert')).textContent)
      .toBe("Couldn't create the setlist. Check your connection and try again.");
  });

  it('clears the message when the name is edited', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setlistsState.createSetlist.mockRejectedValue(new Error('offline'));
    const { input } = startCreate('Friday Gig');
    await screen.findByRole('alert');

    fireEvent.change(input, { target: { value: 'Friday Gig 2' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens the new setlist on success with no message', async () => {
    setlistsState.createSetlist.mockResolvedValue('sl-new');
    const { onSelectSetlist } = startCreate('Friday Gig');

    await vi.waitFor(() => expect(onSelectSetlist).toHaveBeenCalledWith(expect.objectContaining({ id: 'sl-new', name: 'Friday Gig' })));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
