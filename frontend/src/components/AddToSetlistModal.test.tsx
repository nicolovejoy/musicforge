// @vitest-environment happy-dom
//
// #309: Add to Setlist used to be a hover-only dropdown in both viewers, with
// a dead band between the trigger and the panel that dismissed it on any
// pointer movement toward it ("exactly straight down" or it vanished). This
// component replaces that dropdown: a backdrop modal following the house
// pattern (#301's ChartOptionsModal, the barstock key picker) — click/Enter
// to open, backdrop click or Escape to dismiss, no hover-driven visibility at
// all. These tests pin the modal's own contract; PDFViewer.addToSetlist.test.tsx
// and BarstockViewer.addToSetlist.test.tsx pin that each viewer's trigger
// opens it on click (not hover) and that mouse movement never closes it.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { AddToSetlistModal } from './AddToSetlistModal';
import type { Setlist } from '@/types/setlist';
import type { Group } from '@/types/group';
import { __resetDialogStack } from '@/utils/dialogStack';

afterEach(() => {
  cleanup();
  __resetDialogStack();
  vi.restoreAllMocks();
});

const setlistsState = vi.hoisted(() => ({
  setlists: [] as Setlist[],
  loading: false,
  addItem: vi.fn(),
  createSetlist: vi.fn(),
  duplicateSetlist: vi.fn(),
  updateItem: vi.fn(),
}));

const authState = vi.hoisted(() => ({ user: { uid: 'u1' } }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => authState,
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: setlistsState.setlists,
    loading: setlistsState.loading,
    addItem: setlistsState.addItem,
    createSetlist: setlistsState.createSetlist,
    duplicateSetlist: setlistsState.duplicateSetlist,
    updateItem: setlistsState.updateItem,
  }),
}));

// Every setlist belongs to exactly one band (firestore.rules: setlists create
// requires groupId != null + membership). The modal resolves the band the
// same way the Setlists page does: last-used, else the sole band, else a
// picker. Default to one band so the older tests need no band setup.
const groupsState = vi.hoisted(() => ({
  groups: [] as Group[],
  loaded: true,
  lastUsedGroupId: undefined as string | undefined,
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: groupsState.groups, loaded: groupsState.loaded }),
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: groupsState.lastUsedGroupId ? { lastUsedGroupId: groupsState.lastUsedGroupId } : null,
  }),
}));

function makeGroup(id: string, name = `Band ${id}`): Group {
  return { id, name, code: `code-${id}`, createdAt: new Date(), updatedAt: new Date() };
}

function makeSetlist(overrides: Partial<Setlist> = {}): Setlist {
  return {
    id: 'sl-1',
    name: 'Friday Gig',
    ownerId: 'u1',
    shares: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [],
    ...overrides,
  };
}

function renderModal(props: Partial<React.ComponentProps<typeof AddToSetlistModal>> = {}) {
  const onClose = vi.fn();
  const result = render(
    <AddToSetlistModal
      songTitle="Autumn Leaves"
      songID="song-123"
      rendition={{ title: 'Autumn Leaves', concertKey: 'ef', octaveOffset: 0, tempoBpm: 120, timeSignature: '4/4' }}
      onClose={onClose}
      {...props}
    />
  );
  return { ...result, onClose };
}

describe('AddToSetlistModal', () => {
  beforeEach(() => {
    groupsState.groups = [makeGroup('g1')];
    groupsState.loaded = true;
    groupsState.lastUsedGroupId = undefined;
  });

  afterEach(() => {
    setlistsState.setlists = [];
    setlistsState.loading = false;
    setlistsState.addItem.mockReset();
    setlistsState.createSetlist.mockReset();
    setlistsState.duplicateSetlist.mockReset();
    setlistsState.updateItem.mockReset();
  });

  it('lists the user\'s setlists and adds the song with title/songID and the whole rendition on click', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    const { onClose } = renderModal();

    fireEvent.click(screen.getByText('Friday Gig'));

    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'Autumn Leaves',
      songID: 'song-123',
      rendition: { title: 'Autumn Leaves', concertKey: 'ef', octaveOffset: 0, tempoBpm: 120, timeSignature: '4/4' },
    }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('writes the chart id onto the row when the caller knows it (chart library stage 1)', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal({ chartId: 'nico/autumn-leaves' });

    fireEvent.click(screen.getByText('Friday Gig'));

    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', expect.objectContaining({
      songID: 'song-123',
      chartId: 'nico/autumn-leaves',
    })));
  });

  it('writes a PDF\'s file hash onto the row when the caller knows it, and no field when not (chart import Phase 3, Part B)', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal({ pdfSha256: 'sha-x' });
    fireEvent.click(screen.getByText('Friday Gig'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', expect.objectContaining({ pdfSha256: 'sha-x' })));

    cleanup();
    setlistsState.addItem.mockClear();
    renderModal();
    fireEvent.click(screen.getByText('Friday Gig'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalled());
    expect(setlistsState.addItem.mock.calls[0][1]).not.toHaveProperty('pdfSha256');
  });

  it('writes a song\'s page range of a PDF with many songs onto the row when the caller knows it', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal({ pdfSha256: 'h', pdfPages: '7-12' });
    fireEvent.click(screen.getByText('Friday Gig'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', expect.objectContaining({ pdfSha256: 'h', pdfPages: '7-12' })));
  });

  it('writes a PDF\'s own key onto the row when the caller knows it, and no field when not', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal({ pdfKey: 'gm' });
    fireEvent.click(screen.getByText('Friday Gig'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', expect.objectContaining({ pdfKey: 'gm' })));

    cleanup();
    setlistsState.addItem.mockClear();
    renderModal();
    fireEvent.click(screen.getByText('Friday Gig'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalled());
    expect(setlistsState.addItem.mock.calls[0][1]).not.toHaveProperty('pdfKey');
  });

  it('writes no tempo/time signature when the rendition has none', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal({ rendition: { title: 'Autumn Leaves', concertKey: 'ef', octaveOffset: 0 }, songID: undefined });

    fireEvent.click(screen.getByText('Friday Gig'));

    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'Autumn Leaves',
      songID: null,
      rendition: { title: 'Autumn Leaves', concertKey: 'ef', octaveOffset: 0 },
    }));
  });

  it('normalizes a chart-form key', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal({ rendition: { title: 'Autumn Leaves', concertKey: 'Eb', octaveOffset: 1, options: { hideLyrics: true } } });
    fireEvent.click(screen.getByText('Friday Gig'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'Autumn Leaves',
      songID: 'song-123',
      rendition: { title: 'Autumn Leaves', concertKey: 'ef', octaveOffset: 1, options: { hideLyrics: true } },
    }));
  });

  it('does not store the song default tempo as an override', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal({ catalogTempo: { tempoBpm: 120, timeSignature: '4/4' } });
    fireEvent.click(screen.getByText('Friday Gig'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'Autumn Leaves',
      songID: 'song-123',
      rendition: { title: 'Autumn Leaves', concertKey: 'ef', octaveOffset: 0 },
    }));
  });

  it('disables a book-bound setlist row — membership is the book\'s', () => {
    setlistsState.setlists = [makeSetlist({ sourceBook: 'Happy Campers Book' })];
    renderModal();

    const row = screen.getByText('Friday Gig').closest('button')! as HTMLButtonElement;
    expect(row.disabled).toBe(true);
    fireEvent.click(row);
    expect(setlistsState.addItem).not.toHaveBeenCalled();
  });

  it('creates a new setlist inline and adds the song to it', async () => {
    setlistsState.setlists = [];
    setlistsState.createSetlist.mockResolvedValue('sl-new');
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal();

    fireEvent.change(screen.getByPlaceholderText('Create new setlist...'), {
      target: { value: 'New Setlist' },
    });
    fireEvent.click(screen.getByLabelText('Create setlist'));

    await waitFor(() => expect(setlistsState.createSetlist).toHaveBeenCalledWith('New Setlist'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-new', expect.objectContaining({
      songTitle: 'Autumn Leaves',
    })));
  });

  it('offers Copy to add for a shared setlist and adds to the copy', async () => {
    setlistsState.setlists = [makeSetlist({ ownerId: 'u2', shares: [{ kind: 'group', id: 'g1' }] })];
    setlistsState.duplicateSetlist.mockResolvedValue('sl-copy');
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal();

    fireEvent.click(screen.getByText('Copy to add'));
    fireEvent.click(screen.getByRole('button', { name: 'Copy and add' }));

    await waitFor(() => expect(setlistsState.duplicateSetlist).toHaveBeenCalledWith('sl-1'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-copy', expect.objectContaining({ songTitle: 'Autumn Leaves' })));
  });

  it('offers Copy to add for a non-owner legacy setlist without shares', async () => {
    setlistsState.setlists = [makeSetlist({ ownerId: 'u2', shares: undefined })];
    setlistsState.duplicateSetlist.mockResolvedValue('sl-copy');
    setlistsState.addItem.mockResolvedValue(undefined);
    renderModal();

    fireEvent.click(screen.getByText('Copy to add'));
    fireEvent.click(screen.getByRole('button', { name: 'Copy and add' }));

    await waitFor(() => expect(setlistsState.duplicateSetlist).toHaveBeenCalledWith('sl-1'));
    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-copy', expect.objectContaining({ songTitle: 'Autumn Leaves' })));
  });

  const itemIt1 = { id: 'it-1', songTitle: 'Autumn Leaves' } as Setlist['items'][number];

  it('updates the item in place for the setlist the chart came from', async () => {
    setlistsState.setlists = [makeSetlist({ items: [itemIt1] })];
    setlistsState.updateItem.mockResolvedValue(undefined);
    const onAdded = vi.fn();
    const { onClose } = renderModal({ currentSetlist: { setlistId: 'sl-1', itemId: 'it-1' }, onAdded });

    expect(screen.getByText('Update Autumn Leaves here')).toBeTruthy();
    fireEvent.click(screen.getByText('Friday Gig'));

    await waitFor(() => expect(setlistsState.updateItem).toHaveBeenCalledWith('sl-1', 'it-1', expect.objectContaining({ concertKey: 'ef' })));
    expect(setlistsState.addItem).not.toHaveBeenCalled();
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ id: 'sl-1', name: 'Friday Gig' })));
    expect(onClose).toHaveBeenCalled();
  });

  it('a failed in-place update shows a full sentence and stays open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setlistsState.setlists = [makeSetlist({ items: [itemIt1] })];
    setlistsState.updateItem.mockRejectedValue({ code: 'permission-denied' });
    const onAdded = vi.fn();
    const { onClose } = renderModal({ currentSetlist: { setlistId: 'sl-1', itemId: 'it-1' }, onAdded });

    fireEvent.click(screen.getByText('Friday Gig'));

    expect((await screen.findByRole('alert')).textContent)
      .toBe("Couldn't update Autumn Leaves in Friday Gig: reload the page and try again.");
    expect(onAdded).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('adds a new item when the item the chart came from was deleted', async () => {
    setlistsState.setlists = [makeSetlist({ items: [] })];
    setlistsState.addItem.mockResolvedValue(undefined);
    const onAdded = vi.fn();
    renderModal({ currentSetlist: { setlistId: 'sl-1', itemId: 'it-1' }, onAdded });

    expect(screen.queryByText('Update Autumn Leaves here')).toBeNull();
    fireEvent.click(screen.getByText('Friday Gig'));

    await waitFor(() => expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', expect.objectContaining({ songTitle: 'Autumn Leaves' })));
    expect(setlistsState.updateItem).not.toHaveBeenCalled();
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ id: 'sl-1' })));
  });

  it('a current setlist missing from the list shows the ordinary rows', () => {
    setlistsState.setlists = [makeSetlist({ id: 'sl-2', name: 'Other' })];
    renderModal({ currentSetlist: { setlistId: 'sl-1', itemId: 'it-1' } });
    expect(screen.queryByText('Update Autumn Leaves here')).toBeNull();
    expect(screen.getByText('Other')).toBeTruthy();
  });

  describe('Copy to add confirms in a dialog', () => {
    const copyTitle = 'Copy Friday Gig and add Autumn Leaves?';
    const copyBody =
      'You\'ll get your own setlist, "Friday Gig (Copy)", with the same songs and keys plus Autumn Leaves in the key shown now. Friday Gig itself is not changed.';

    it('tapping a copy row opens the dialog and copies nothing', () => {
      setlistsState.setlists = [makeSetlist({ ownerId: 'u2' })];
      renderModal();

      fireEvent.click(screen.getByText('Friday Gig'));

      const dialog = screen.getByRole('dialog', { name: copyTitle });
      expect(dialog.textContent).toContain(copyBody);
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
      expect(setlistsState.duplicateSetlist).not.toHaveBeenCalled();
      expect(setlistsState.addItem).not.toHaveBeenCalled();
      // The row subtext stays as it was.
      expect(screen.getByText('Copy to add')).toBeTruthy();
    });

    it('Cancel closes the dialog with no copy, and the modal stays open', () => {
      setlistsState.setlists = [makeSetlist({ ownerId: 'u2' })];
      const { onClose } = renderModal();

      fireEvent.click(screen.getByText('Friday Gig'));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('dialog', { name: copyTitle })).toBeNull();
      expect(screen.getByRole('dialog', { name: 'Add to Setlist' })).toBeTruthy();
      expect(setlistsState.duplicateSetlist).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('Escape closes only the dialog, with no copy', () => {
      setlistsState.setlists = [makeSetlist({ ownerId: 'u2' })];
      const { onClose } = renderModal();

      fireEvent.click(screen.getByText('Friday Gig'));
      expect(screen.getByRole('dialog', { name: copyTitle })).toBeTruthy();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

      expect(screen.queryByRole('dialog', { name: copyTitle })).toBeNull();
      expect(screen.getByRole('dialog', { name: 'Add to Setlist' })).toBeTruthy();
      expect(setlistsState.duplicateSetlist).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('confirm copies once, even on a double click, adds the song to the copy, then closes', async () => {
      setlistsState.setlists = [makeSetlist({ ownerId: 'u2' })];
      setlistsState.duplicateSetlist.mockResolvedValue('sl-copy');
      setlistsState.addItem.mockResolvedValue(undefined);
      const { onClose } = renderModal();

      fireEvent.click(screen.getByText('Friday Gig'));
      const confirm = screen.getByRole('button', { name: 'Copy and add' });
      fireEvent.click(confirm);
      fireEvent.click(confirm);

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(setlistsState.duplicateSetlist).toHaveBeenCalledTimes(1);
      expect(setlistsState.duplicateSetlist).toHaveBeenCalledWith('sl-1');
      expect(setlistsState.addItem).toHaveBeenCalledTimes(1);
      expect(setlistsState.addItem).toHaveBeenCalledWith('sl-copy', expect.objectContaining({ songTitle: 'Autumn Leaves' }));
    });

    it('a failed copy keeps the dialog open with the full failure sentence', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setlistsState.setlists = [makeSetlist({ ownerId: 'u2' })];
      setlistsState.duplicateSetlist.mockRejectedValue(new Error('offline'));
      const onAdded = vi.fn();
      const { onClose } = renderModal({ onAdded });

      fireEvent.click(screen.getByText('Friday Gig'));
      fireEvent.click(screen.getByRole('button', { name: 'Copy and add' }));

      const dialog = screen.getByRole('dialog', { name: copyTitle });
      await waitFor(() =>
        expect(dialog.textContent).toContain("Couldn't copy the setlist. Check your connection and try again."),
      );
      expect(setlistsState.addItem).not.toHaveBeenCalled();
      expect(onAdded).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      // The row is usable again for a retry.
      expect((screen.getByText('Friday Gig').closest('button') as HTMLButtonElement).disabled).toBe(false);
    });
  });

  describe('#548 — a failed write is shown, and onAdded gets the new setlist', () => {
    it('fires onAdded with the inline-created setlist even though the snapshot has not delivered it', async () => {
      setlistsState.setlists = [];
      setlistsState.createSetlist.mockResolvedValue('sl-new');
      setlistsState.addItem.mockResolvedValue(undefined);
      const onAdded = vi.fn();
      const { onClose } = renderModal({ onAdded });

      fireEvent.change(screen.getByPlaceholderText('Create new setlist...'), { target: { value: '  New Setlist ' } });
      fireEvent.click(screen.getByLabelText('Create setlist'));

      await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 'sl-new', name: 'New Setlist' }));
      expect(onClose).toHaveBeenCalled();
    });

    it('fires onAdded with the copy after Copy to add', async () => {
      setlistsState.setlists = [makeSetlist({ ownerId: 'u2', shares: [{ kind: 'group', id: 'g1' }] })];
      setlistsState.duplicateSetlist.mockResolvedValue('sl-copy');
      setlistsState.addItem.mockResolvedValue(undefined);
      const onAdded = vi.fn();
      renderModal({ onAdded });

      fireEvent.click(screen.getByText('Copy to add'));
      fireEvent.click(screen.getByRole('button', { name: 'Copy and add' }));

      await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: 'sl-copy', name: 'Friday Gig (Copy)' }));
    });

    it('shows a permission-denied create inline, keeps the name, and stays open', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setlistsState.createSetlist.mockRejectedValue({ code: 'permission-denied' });
      const onAdded = vi.fn();
      const { onClose } = renderModal({ onAdded });

      const input = screen.getByPlaceholderText('Create new setlist...') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'New Setlist' } });
      fireEvent.click(screen.getByLabelText('Create setlist'));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe("Couldn't create the setlist right now. Reload the page and try again.");
      expect(input.value).toBe('New Setlist');
      expect(setlistsState.addItem).not.toHaveBeenCalled();
      expect(onAdded).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('shows any other create failure as a retry sentence', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setlistsState.createSetlist.mockRejectedValue(new Error('offline'));
      renderModal();

      fireEvent.change(screen.getByPlaceholderText('Create new setlist...'), { target: { value: 'New Setlist' } });
      fireEvent.click(screen.getByLabelText('Create setlist'));

      expect((await screen.findByRole('alert')).textContent)
        .toBe("Couldn't create the setlist. Check your connection and try again.");
    });

    it('shows a failed add inline and stays open', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setlistsState.setlists = [makeSetlist()];
      setlistsState.addItem.mockRejectedValue({ code: 'permission-denied' });
      const onAdded = vi.fn();
      const { onClose } = renderModal({ onAdded });

      fireEvent.click(screen.getByText('Friday Gig'));

      expect((await screen.findByRole('alert')).textContent)
        .toBe("Couldn't add the song right now. Reload the page and try again.");
      expect(onAdded).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('inline create succeeds, the following add fails: add sentence, setlist was created, name field cleared', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setlistsState.setlists = [];
      setlistsState.createSetlist.mockResolvedValue('sl-new');
      setlistsState.addItem.mockRejectedValue({ code: 'permission-denied' });
      const onAdded = vi.fn();
      const { onClose } = renderModal({ onAdded });

      const input = screen.getByPlaceholderText('Create new setlist...') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'New Setlist' } });
      fireEvent.click(screen.getByLabelText('Create setlist'));

      expect((await screen.findByRole('alert')).textContent)
        .toBe("Couldn't add the song right now. Reload the page and try again.");
      expect(setlistsState.createSetlist).toHaveBeenCalledWith('New Setlist');
      expect(setlistsState.addItem).toHaveBeenCalledWith('sl-new', expect.objectContaining({ songTitle: 'Autumn Leaves' }));
      expect(input.value).toBe('');
      expect(onAdded).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('clears the message when the name field is edited', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setlistsState.createSetlist.mockRejectedValue(new Error('offline'));
      renderModal();

      const input = screen.getByPlaceholderText('Create new setlist...');
      fireEvent.change(input, { target: { value: 'New Setlist' } });
      fireEvent.click(screen.getByLabelText('Create setlist'));
      await screen.findByRole('alert');

      fireEvent.change(input, { target: { value: 'New Setlist 2' } });
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('clears the message on the next attempt', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      setlistsState.setlists = [makeSetlist()];
      setlistsState.addItem.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
      const { onClose } = renderModal();

      fireEvent.click(screen.getByText('Friday Gig'));
      await screen.findByRole('alert');
      fireEvent.click(screen.getByText('Friday Gig'));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  describe('dismissal (#309 — no more hover, no more dead band)', () => {
    // The backdrop is the modal's outermost element.
    const backdrop = (container: HTMLElement) => container.firstElementChild as HTMLElement;

    it('clicking the backdrop closes the modal', () => {
      const { container, onClose } = renderModal();
      fireEvent.click(backdrop(container));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('clicking inside the panel does not close it', () => {
      setlistsState.setlists = [makeSetlist()];
      const { onClose } = renderModal();
      // Real interactions inside the modal that keep it open — the heading and
      // the "Adding X to..." blurb, neither of which is the row itself.
      fireEvent.click(screen.getByText('Add to Setlist'));
      fireEvent.click(screen.getByText('Autumn Leaves'));
      expect(onClose).not.toHaveBeenCalled();
    });

    it('moving the mouse across the panel — including out of it — never closes it (the dead-band bug is structurally gone)', () => {
      setlistsState.setlists = [makeSetlist()];
      const { container, onClose } = renderModal();
      const panel = backdrop(container).firstElementChild as HTMLElement;

      // MUTATION GUARD: reintroduce onMouseEnter/onMouseLeave anywhere in this
      // tree bound to visibility and one of these fires a close.
      fireEvent.mouseEnter(panel);
      fireEvent.mouseMove(panel);
      fireEvent.mouseLeave(panel);
      fireEvent.mouseEnter(backdrop(container));
      fireEvent.mouseLeave(backdrop(container));

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByText('Add to Setlist')).toBeTruthy();
    });

    it('is a labelled modal dialog (matches the trigger\'s aria-haspopup="dialog")', () => {
      renderModal();
      const dialog = screen.getByRole('dialog', { name: 'Add to Setlist' });
      expect(dialog.getAttribute('aria-modal')).toBe('true');
    });

    it('moves focus into the dialog on open and back to the opener on close (#309 I1)', () => {
      const opener = document.createElement('button');
      document.body.appendChild(opener);
      opener.focus();
      const { unmount } = renderModal();
      const dialog = screen.getByRole('dialog');
      expect(dialog.contains(document.activeElement)).toBe(true);
      unmount();
      expect(document.activeElement).toBe(opener);
      opener.remove();
    });

    it('Escape closes it, even with focus in the new-setlist name field', () => {
      const { onClose } = renderModal();
      const input = screen.getByPlaceholderText('Create new setlist...');
      input.focus();
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('the X button closes it', () => {
      const { onClose } = renderModal();
      fireEvent.click(screen.getByLabelText('Close'));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
