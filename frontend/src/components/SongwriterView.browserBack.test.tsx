// @vitest-environment jsdom
//
// Browser Back from the SongForge editor (Tom's feedback T5): opening the
// editor adds one history entry marked { songforgeEditor: true }; the address
// stays /songforge; browser Back does what the in-app Back does.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StrictMode } from 'react';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import type { SongwriterDraft } from '@/types/songwriter';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }
beforeEach(() => { vi.stubGlobal('ResizeObserver', MockResizeObserver); });

vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));

const auth = vi.hoisted(() => ({ user: { uid: 'u', email: 'owner@example.com' } as { uid: string; email: string } | null }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: { displayName: 'Nico' } }) }));

const storage = vi.hoisted(() => ({
  status: 'connected' as string, remembered: true as boolean | null, reconnectNeeded: false,
  version: 0, error: null as string | null,
  restore: vi.fn(async () => false), connect: vi.fn(async () => {}), disconnect: vi.fn(), store: null as unknown, mutate: vi.fn(),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));

vi.mock('@/services/api', () => ({ api: { saveToCatalog: vi.fn(), unpublishSong: vi.fn() } }));
vi.mock('@/services/songwriterFirestoreService', () => ({
  updateDraftCatalogStatus: vi.fn(async () => {}), updateDraftDisplayKey: vi.fn(async () => {}),
  createDraftVersion: vi.fn(async () => {}), subscribeToDraftVersions: vi.fn(() => () => {}), restoreDraftVersion: vi.fn(async () => {}),
}));
vi.mock('@/services/setlistFirestoreService', () => ({ upsertMyCompositions: vi.fn() }));

const songwriter = vi.hoisted(() => ({
  drafts: [] as SongwriterDraft[], loading: false,
  createDraft: vi.fn(async () => 'new-1'), deleteDraft: vi.fn(), updateContent: vi.fn(async () => {}),
  sourceOf: vi.fn(() => 'firestore' as const),
  moveDraftToDrive: vi.fn(async () => ({ id: 'drv-9', duplicateLeftBehind: false })),
}));
vi.mock('@/contexts/SongwriterContext', () => ({ useSongwriter: () => songwriter }));

import { DRAFT_SAVE_COPY } from './lazyDraftLogic';
import { DriveError } from '@/storage/driveTypes';
import { SongwriterView } from './SongwriterView';

function firestoreDraft(over: Partial<SongwriterDraft> = {}): SongwriterDraft {
  return {
    id: 'fs-1', ownerId: 'u', title: 'Firestore Tune', source: 'firestore',
    content: 'Title: Firestore Tune\nKey: C\nTempo: 120\nTime: 4/4\n\n[1]\n| C | G |',
    catalogStatus: 'draft', createdAt: new Date('2026-09-01T00:00:00Z'), updatedAt: new Date('2026-09-01T00:00:00Z'), ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  songwriter.drafts = [firestoreDraft()];
  songwriter.createDraft = vi.fn(async () => 'new-1');
  songwriter.updateContent = vi.fn(async () => {});
  songwriter.sourceOf = vi.fn(() => 'firestore' as const);
  storage.restore.mockReset().mockResolvedValue(false);
  // Earlier tests may have gone back; a push now drops any forward entries and
  // puts us at the end, so the length counts below are exact.
  window.history.pushState(null, '', '/songforge');
  window.history.replaceState(null, '', '/songforge');
  storage.status = 'connected';
  storage.remembered = true;
  storage.error = null;
  auth.user = { uid: 'u', email: 'owner@example.com' };
});

const editor = () => screen.getByPlaceholderText(/Title: My Song/) as HTMLTextAreaElement;
const mark = () => (window.history.state as { usr?: unknown } | null)?.usr;
const browserBack = async () => { await act(async () => { window.history.back(); }); };
const renderView = () => render(<BrowserRouter><SongwriterView /></BrowserRouter>);

describe('SongwriterView + browser Back', () => {
  it('opening a stored draft adds one marked history entry and keeps the address', async () => {
    renderView();
    const before = window.history.length;
    fireEvent.click(screen.getByText('Firestore Tune'));
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    expect(window.history.length).toBe(before + 1);
    expect(window.location.pathname).toBe('/songforge');
    expect(window.location.search).toBe('');
  });

  it('browser Back from the editor saves the edit and shows the drafts list', async () => {
    renderView();
    fireEvent.click(screen.getByText('Firestore Tune'));
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    const edited = `${editor().value}\n| F |`;
    fireEvent.change(editor(), { target: { value: edited } });
    await browserBack();
    await waitFor(() => expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull());
    expect(songwriter.updateContent).toHaveBeenCalledWith('fs-1', edited);
    expect(screen.getByText('Firestore Tune')).toBeTruthy();
    expect(window.location.pathname).toBe('/songforge');
    expect(mark()).not.toEqual({ songforgeEditor: true });
  });

  it('opening a stored draft under StrictMode still adds exactly one entry', async () => {
    render(<StrictMode><BrowserRouter><SongwriterView /></BrowserRouter></StrictMode>);
    const before = window.history.length;
    fireEvent.click(screen.getByText('Firestore Tune'));
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    expect(window.history.length).toBe(before + 1);
  });

  it('in-app Back shows the drafts list and pops the editor entry', async () => {
    // Two entries: Home, then /songforge. In-app Back must step back one (pop), not clear in place.
    window.history.pushState(null, '', '/');
    window.history.pushState(null, '', '/songforge');
    renderView();
    fireEvent.click(screen.getByText('Firestore Tune'));
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
    await waitFor(() => expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull());
    await waitFor(() => expect(mark()).not.toEqual({ songforgeEditor: true }));
    expect(window.location.pathname).toBe('/songforge');
    // The editor's entry is gone: one more Back lands on Home, not on a leftover /songforge entry.
    await browserBack();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('browser Back while a save is in flight closes the editor once', async () => {
    let finish!: () => void;
    songwriter.updateContent.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const goSpy = vi.spyOn(window.history, 'go');
    renderView();
    fireEvent.click(screen.getByText('Firestore Tune'));
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    fireEvent.change(editor(), { target: { value: `${editor().value}\n| F |` } });
    // In-app Back starts the save, then the browser Back arrives mid-save.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
    await browserBack();
    // The browser Back has landed (the entry's mark is gone) while the save is still pending.
    await waitFor(() => expect(mark()).not.toEqual({ songforgeEditor: true }));
    await act(async () => { finish(); });
    await waitFor(() => expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull());
    expect(songwriter.updateContent).toHaveBeenCalledTimes(1);
    // The browser Back already took the step back: the app pops nothing of its own.
    expect(goSpy).not.toHaveBeenCalled();
    expect(mark()).not.toEqual({ songforgeEditor: true });
  });

  it('a refused browser Back keeps the editor, shows the notice and puts the entry back', async () => {
    songwriter.createDraft = vi.fn(async () => { throw new Error('network down'); });
    renderView();
    fireEvent.click(screen.getAllByRole('button', { name: /New Draft/ })[0]);
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    fireEvent.change(editor(), { target: { value: editor().value.replace('Title:', 'Title: Flaky') } });
    expect(await screen.findByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeTruthy();
    await browserBack();
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    expect(editor().value).toMatch(/Title: Flaky/);
    expect(screen.getByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeTruthy();
    expect(window.location.pathname).toBe('/songforge');
  });

  describe('a draft saved before, whose save now fails', () => {
    const openAndEdit = async () => {
      renderView();
      fireEvent.click(screen.getByText('Firestore Tune'));
      await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
      const edited = `${editor().value}\n| F |`;
      fireEvent.change(editor(), { target: { value: edited } });
      return edited;
    };
    const inAppBack = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); }); };

    it('in-app Back keeps the editor and the text, with the notice; once the save works, Back saves and leaves', async () => {
      songwriter.updateContent.mockRejectedValueOnce(new Error('network down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const edited = await openAndEdit();
      await inAppBack();
      expect(await screen.findByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeTruthy();
      expect(editor().value).toBe(edited);
      expect(mark()).toEqual({ songforgeEditor: true });
      // The connection is back: the same Back saves, clears the notice and leaves.
      await inAppBack();
      await waitFor(() => expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull());
      expect(songwriter.updateContent).toHaveBeenLastCalledWith('fs-1', edited);
      expect(screen.queryByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeNull();
      await waitFor(() => expect(mark()).not.toEqual({ songforgeEditor: true }));
    });

    it('browser Back keeps the editor, shows the notice and puts the entry back', async () => {
      songwriter.updateContent.mockRejectedValueOnce(new Error('network down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const edited = await openAndEdit();
      await browserBack();
      expect(await screen.findByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeTruthy();
      await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
      expect(editor().value).toBe(edited);
      await browserBack();
      await waitFor(() => expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull());
      expect(songwriter.updateContent).toHaveBeenLastCalledWith('fs-1', edited);
      await waitFor(() => expect(mark()).not.toEqual({ songforgeEditor: true }));
    });

    it('an ended Drive session offers Reconnect and Copy text, not "Check your connection"', async () => {
      songwriter.updateContent.mockRejectedValueOnce(new DriveError('unauthorized', 'disconnected'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const edited = await openAndEdit();
      await inAppBack();
      expect(await screen.findByText(DRAFT_SAVE_COPY.backSaveReconnect)).toBeTruthy();
      expect(screen.queryByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeNull();
      expect(editor().value).toBe(edited);
      fireEvent.click(screen.getByRole('button', { name: 'Reconnect Google Drive' }));
      expect(storage.connect).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: DRAFT_SAVE_COPY.copyText })).toBeTruthy();
    });

    it('a Drive draft whose connection is gone (no store to write to) offers Reconnect too', async () => {
      songwriter.sourceOf = vi.fn(() => 'drive' as const) as unknown as typeof songwriter.sourceOf;
      songwriter.drafts = [firestoreDraft({ source: 'drive' })];
      storage.status = 'error';
      songwriter.updateContent.mockRejectedValueOnce(new Error('Storage is not connected'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await openAndEdit();
      await inAppBack();
      expect(await screen.findByText(DRAFT_SAVE_COPY.backSaveReconnect)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Reconnect Google Drive' })).toBeTruthy();
    });

    it('a file that is gone says so and offers Copy text, with no Reconnect', async () => {
      songwriter.updateContent.mockRejectedValueOnce(new DriveError('not_found', 'File not found', 404));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const writeText = vi.fn(async () => {});
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
      const edited = await openAndEdit();
      await inAppBack();
      expect(await screen.findByText(DRAFT_SAVE_COPY.backSaveMissing)).toBeTruthy();
      expect(screen.queryByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Reconnect Google Drive' })).toBeNull();
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: DRAFT_SAVE_COPY.copyText })); });
      expect(writeText).toHaveBeenCalledWith(edited);
      expect(await screen.findByRole('button', { name: DRAFT_SAVE_COPY.copied })).toBeTruthy();
      expect(editor().value).toBe(edited);
    });

    it('Escape keeps the editor and shows the notice', async () => {
      songwriter.updateContent.mockRejectedValueOnce(new Error('network down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const edited = await openAndEdit();
      await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
      expect(await screen.findByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeTruthy();
      expect(editor().value).toBe(edited);
    });

    it('a failed save on entering the preview stays quiet', async () => {
      songwriter.updateContent.mockRejectedValueOnce(new Error('network down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await openAndEdit();
      await act(async () => { fireEvent.click(screen.getByTitle('Preview only')); });
      await waitFor(() => expect(songwriter.updateContent).toHaveBeenCalledTimes(1));
      expect(screen.getByText(DRAFT_SAVE_COPY.statusUnsaved)).toBeTruthy();
      expect(screen.queryByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeNull();
    });

    it('a failed background autosave stays quiet', async () => {
      songwriter.updateContent.mockRejectedValueOnce(new Error('network down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      renderView();
      fireEvent.click(screen.getByText('Firestore Tune'));
      await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
      vi.useFakeTimers();
      try {
        fireEvent.change(editor(), { target: { value: `${editor().value}\n| F |` } });
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
        expect(songwriter.updateContent).toHaveBeenCalledTimes(1);
        expect(screen.getByText(DRAFT_SAVE_COPY.statusUnsaved)).toBeTruthy();
        expect(screen.queryByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('text put back to what was last saved leaves on Back with no write', async () => {
      songwriter.updateContent.mockRejectedValueOnce(new Error('network down'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const edited = await openAndEdit();
      await inAppBack();
      expect(await screen.findByText(DRAFT_SAVE_COPY.firstWriteFailed)).toBeTruthy();
      fireEvent.change(editor(), { target: { value: edited.replace('\n| F |', '') } });
      await inAppBack();
      await waitFor(() => expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull());
      expect(songwriter.updateContent).toHaveBeenCalledTimes(1);
    });
  });

  it('browser Back with the open draft gone closes instead of trapping the user', async () => {
    window.history.pushState(null, '', '/');
    window.history.pushState(null, '', '/songforge');
    const view = renderView();
    fireEvent.click(screen.getByText('Firestore Tune'));
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    // The draft is deleted elsewhere: the list shows, but the view still counts as editing.
    songwriter.drafts = [firestoreDraft({ id: 'fs-2', title: 'Other Tune' })];
    view.rerender(<BrowserRouter><SongwriterView /></BrowserRouter>);
    await waitFor(() => expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull());
    await browserBack();
    await waitFor(() => expect(mark()).not.toEqual({ songforgeEditor: true }));
    expect(screen.getByText('Other Tune')).toBeTruthy();
    expect(window.location.pathname).toBe('/songforge');
    // One more Back leaves /songforge.
    await browserBack();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('a save that fails after the view has unmounted does not pull the user back', async () => {
    let fail!: (err: Error) => void;
    songwriter.createDraft = vi.fn(() => new Promise<string>((_, reject) => { fail = reject; }));
    const view = renderView();
    fireEvent.click(screen.getAllByRole('button', { name: /New Draft/ })[0]);
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    fireEvent.change(editor(), { target: { value: editor().value.replace('Title:', 'Title: Hung') } });
    await browserBack();
    // The Back has landed; the close waits on the hung first write.
    await waitFor(() => expect(mark()).not.toEqual({ songforgeEditor: true }));
    view.unmount();
    const lengthBefore = window.history.length;
    await act(async () => { fail(new Error('network down')); });
    expect(mark()).not.toEqual({ songforgeEditor: true });
    expect(window.history.length).toBe(lengthBefore);
  });

  it('a marked entry with no editor open is cleared and shows the drafts list', async () => {
    window.history.replaceState({ usr: { songforgeEditor: true }, key: 'k', idx: 0 }, '', '/songforge');
    renderView();
    await waitFor(() => expect(mark()).not.toEqual({ songforgeEditor: true }));
    expect(screen.getByText('Firestore Tune')).toBeTruthy();
    expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull();
  });

  describe('closing the tab', () => {
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event;
    };

    it('asks before leaving while an edit is not yet written', async () => {
      songwriter.updateContent.mockImplementation(() => new Promise<void>(() => {}));
      renderView();
      fireEvent.click(screen.getByText('Firestore Tune'));
      await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
      fireEvent.change(editor(), { target: { value: `${editor().value}\n| F |` } });
      expect(unload().defaultPrevented).toBe(true);
    });

    it('does not ask for an open draft with nothing unwritten', async () => {
      renderView();
      fireEvent.click(screen.getByText('Firestore Tune'));
      await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
      expect(unload().defaultPrevented).toBe(false);
    });

    it('does not ask after the editor has closed', async () => {
      renderView();
      fireEvent.click(screen.getByText('Firestore Tune'));
      await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
      fireEvent.change(editor(), { target: { value: `${editor().value}\n| F |` } });
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
      await waitFor(() => expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull());
      expect(unload().defaultPrevented).toBe(false);
    });
  });

  it('?draft=Title opens the editor with exactly one new entry and no draft param', async () => {
    window.history.replaceState(null, '', '/songforge?draft=Firestore%20Tune');
    const before = window.history.length;
    renderView();
    await waitFor(() => expect(screen.getByPlaceholderText(/Title: My Song/)).toBeTruthy());
    await waitFor(() => expect(mark()).toEqual({ songforgeEditor: true }));
    expect(window.location.search).toBe('');
    expect(window.history.length).toBe(before + 1);
  });
});
