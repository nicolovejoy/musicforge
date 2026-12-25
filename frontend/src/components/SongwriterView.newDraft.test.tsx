// @vitest-environment jsdom
//
// The view submits creation intents and renders failures; the provider owns
// placement. "Move to Drive" remains an explicit action on unsaved drafts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { MetronomeEngine } from '@/lib/metronomeEngine';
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

import { DraftCreationBlocked } from '@/storage/draftDestination';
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
  songwriter.drafts = [];
  songwriter.createDraft = vi.fn(async () => 'new-1');
  storage.restore.mockReset().mockResolvedValue(false);
  window.history.replaceState({}, '', '/songforge');
  storage.status = 'connected';
  storage.remembered = true;
  storage.error = null;
  auth.user = { uid: 'u', email: 'owner@example.com' };
});

const newDraft = () => screen.getAllByRole('button', { name: /New Draft/ })[0];

describe('SongwriterView + New Draft (#481)', () => {
  it('opens an opaque paper metronome over the draft editor', async () => {
    vi.spyOn(MetronomeEngine.prototype, 'start').mockImplementation(() => {});
    songwriter.drafts = [firestoreDraft()];
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(screen.getByText('Firestore Tune'));
    await act(async () => { fireEvent.click(screen.getByTitle('Start metronome')); });
    // #710: the floating control names its buttons; in SongForge it carries
    // the chrome wash and the body's ink (no floating ink class), so it reads
    // on paper and in studio alike.
    const control = screen.getByRole('slider', { name: 'Tempo 120 BPM, drag or use arrow keys to change' }).parentElement!;
    expect(control.className.split(/\s+/)).toContain('bg-black/25');
    expect(control.className).not.toContain('viewer-floating-ink');
    fireEvent.click(screen.getByRole('button', { name: 'Metronome options' }));
    const panel = document.querySelector('[data-metronome-panel]')!;
    expect(panel).not.toBeNull();
    expect(panel.classList.contains('bg-panel')).toBe(true);
    expect(panel.closest('[data-ground]')!.getAttribute('data-ground')).toBe('paper');
  });

  // #727: New Draft opens the editor on an in-memory template. Nothing is
  // written until the user edits it or gives it a name; Back on an untouched
  // draft leaves no file and no Drafts row.
  const editor = () => screen.getByPlaceholderText(/Title: My Song/) as HTMLTextAreaElement;
  const type = (value: string) => fireEvent.change(editor(), { target: { value } });

  it('New Draft opens the editor without writing anything', async () => {
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(newDraft());
    expect(editor().value).toMatch(/^Title:\nAuthor: Nico\n/);
    await act(async () => { await Promise.resolve(); });
    expect(songwriter.createDraft).not.toHaveBeenCalled();
    expect(songwriter.updateContent).not.toHaveBeenCalled();
    expect(storage.restore).not.toHaveBeenCalled();
    expect(storage.connect).not.toHaveBeenCalled();
  });

  it('Back on an untouched new draft discards it: no file, no Drafts row', async () => {
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(newDraft());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
    expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull();
    expect(songwriter.createDraft).not.toHaveBeenCalled();
    expect(songwriter.updateContent).not.toHaveBeenCalled();
    expect(screen.getByText(/No drafts yet/)).toBeTruthy();
  });

  it('a title entry creates the file at once, with the typed content', async () => {
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(newDraft());
    const titled = editor().value.replace('Title:', 'Title: Smoke 727');
    type(titled);
    expect(songwriter.createDraft).toHaveBeenCalledWith(titled);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
    expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
    expect(songwriter.updateContent).not.toHaveBeenCalled();
  });

  it('the first content change creates the file at once, without the autosave delay; later changes update it after it', async () => {
    vi.useFakeTimers();
    try {
      render(<BrowserRouter><SongwriterView /></BrowserRouter>);
      fireEvent.click(newDraft());
      expect(screen.queryByText('Draft saved')).toBeNull();
      const edited = `${editor().value}| G |\n`;
      type(edited);
      expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
      expect(songwriter.createDraft).toHaveBeenCalledWith(edited);
      expect(screen.getByText('Draft saved')).toBeTruthy();
      const again = `${edited}| D |\n`;
      type(again);
      expect(screen.queryByText('Draft saved')).toBeNull();
      expect(screen.getByText('Unsaved changes')).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
      expect(songwriter.updateContent).toHaveBeenCalledWith('new-1', again);
    } finally {
      vi.useRealTimers();
    }
  });

  it('typing during the in-flight first write stays Unsaved changes when it lands', async () => {
    vi.useFakeTimers();
    try {
      let release: (id: string) => void = () => {};
      songwriter.createDraft = vi.fn(() => new Promise<string>((r) => { release = r; }));
      render(<BrowserRouter><SongwriterView /></BrowserRouter>);
      fireEvent.click(newDraft());
      const edited = `${editor().value}| G |\n`;
      type(edited);
      expect(screen.getByText('Saving…')).toBeTruthy();
      type(`${edited}| D |\n`);
      await act(async () => { release('new-1'); await Promise.resolve(); });
      expect(screen.queryByText('Draft saved')).toBeNull();
      expect(screen.getByText('Unsaved changes')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  // Seen on prod 12-25: keystrokes typed while the first write is in flight
  // set the autosave timer; when the create lands the parent re-renders, and
  // the editor's unmount flush ran on that re-render, killing the timer and
  // writing with no status. "Draft saved" never showed.
  it('keystrokes during the in-flight first write still end on Draft saved after the autosave delay', async () => {
    vi.useFakeTimers();
    try {
      let release: (id: string) => void = () => {};
      songwriter.createDraft = vi.fn(() => new Promise<string>((r) => { release = r; }));
      render(<BrowserRouter><SongwriterView /></BrowserRouter>);
      fireEvent.click(newDraft());
      const template = editor().value;
      type(template.replace('Title:', 'Title: S'));
      type(template.replace('Title:', 'Title: Sm'));
      const last = template.replace('Title:', 'Title: Smo');
      type(last);
      await act(async () => { release('new-1'); await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByText('Unsaved changes')).toBeTruthy();
      expect(songwriter.updateContent).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(songwriter.updateContent).toHaveBeenCalledTimes(1);
      expect(songwriter.updateContent).toHaveBeenCalledWith('new-1', last);
      expect(screen.getByText('Draft saved')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a pending edit is still written when the editor really unmounts', async () => {
    vi.useFakeTimers();
    try {
      render(<BrowserRouter><SongwriterView /></BrowserRouter>);
      fireEvent.click(newDraft());
      const template = editor().value;
      type(template.replace('Title:', 'Title: Gone'));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
      const pending = template.replace('Title:', 'Title: Gone Away');
      type(pending);
      expect(songwriter.updateContent).not.toHaveBeenCalled();
      cleanup();
      expect(songwriter.updateContent).toHaveBeenCalledWith('new-1', pending);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reverting to the opening content after a write, then Back, writes the revert', async () => {
    vi.useFakeTimers();
    try {
      render(<BrowserRouter><SongwriterView /></BrowserRouter>);
      fireEvent.click(newDraft());
      const template = editor().value;
      type(`${template}| G |\n`);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
      type(template);
      expect(screen.getByText('Unsaved changes')).toBeTruthy();
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
      expect(songwriter.updateContent).toHaveBeenCalledWith('new-1', template);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the creation operation’s blocked result on the first write and allows another attempt', async () => {
    songwriter.createDraft.mockRejectedValueOnce(new DraftCreationBlocked('drive-unavailable'));
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(newDraft());
    type(editor().value.replace('Title:', 'Title: Blocked'));
    expect(await screen.findByText(/Can't reach Google Drive right now/)).toBeTruthy();
    // Still in the editor, nothing created: the draft stays in memory.
    expect(editor().value).toMatch(/Title: Blocked/);
    expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
    await waitFor(() => expect(songwriter.createDraft).toHaveBeenCalledTimes(2));
    expect(storage.restore).not.toHaveBeenCalled();
  });

  it('a first write that fails for any other reason says so and keeps the editor open', async () => {
    songwriter.createDraft.mockRejectedValueOnce(new Error('network down'));
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(newDraft());
    type(editor().value.replace('Title:', 'Title: Flaky'));
    expect(await screen.findByText(/Could not save the draft/)).toBeTruthy();
    expect(editor().value).toMatch(/Title: Flaky/);
    // The raw error never reaches the user.
    expect(screen.queryByText(/network down/)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
    await waitFor(() => expect(songwriter.createDraft).toHaveBeenCalledTimes(2));
    expect(screen.queryByPlaceholderText(/Title: My Song/)).toBeNull();
  });

  it('does not create twice while the first create is pending', async () => {
    vi.useFakeTimers();
    try {
      let finish!: (id: string) => void;
      songwriter.createDraft.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      render(<BrowserRouter><SongwriterView /></BrowserRouter>);
      fireEvent.click(newDraft());
      type(editor().value.replace('Title:', 'Title: Twice'));
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
      expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
      await act(async () => { finish('new-1'); });
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers explicit recovery beside a blocked first write', async () => {
    songwriter.createDraft.mockRejectedValueOnce(new DraftCreationBlocked('drive-unavailable'));
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(newDraft());
    type(editor().value.replace('Title:', 'Title: Blocked'));
    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect Google Drive' }));
    expect(storage.connect).toHaveBeenCalledOnce();
    expect(songwriter.createDraft).toHaveBeenCalledOnce();
  });

  // The Drive allowlist is gone: the recovery is for any account whose Drive is unavailable.
  it('offers the same recovery to an account that was never on the list', async () => {
    auth.user = { uid: 'u2', email: 'someone@example.com' };
    songwriter.createDraft.mockRejectedValueOnce(new DraftCreationBlocked('drive-unavailable'));
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(newDraft());
    type(editor().value.replace('Title:', 'Title: Blocked'));
    await screen.findByText(/Can't reach Google Drive/);
    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect Google Drive' }));
    expect(storage.connect).toHaveBeenCalledOnce();
  });

  it('offers no Drive recovery when the first write is blocked for being signed out', async () => {
    songwriter.createDraft.mockRejectedValueOnce(new DraftCreationBlocked('signed-out'));
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(newDraft());
    type(editor().value.replace('Title:', 'Title: Blocked'));
    await waitFor(() => expect(songwriter.createDraft).toHaveBeenCalledOnce());
    expect(screen.queryByRole('button', { name: 'Reconnect Google Drive' })).toBeNull();
    expect(storage.connect).not.toHaveBeenCalled();
  });

  it('never makes a destination decision from render-time connection state', async () => {
    storage.status = 'error';
    storage.remembered = null;
    auth.user = { uid: 'u2', email: 'someone@example.com' };
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    expect(songwriter.createDraft).not.toHaveBeenCalled();
    fireEvent.click(newDraft());
    type(editor().value.replace('Title:', 'Title: Decide'));
    await waitFor(() => expect(songwriter.createDraft).toHaveBeenCalledTimes(1));
    expect(storage.restore).not.toHaveBeenCalled();
    expect(storage.connect).not.toHaveBeenCalled();
  });

  it('once created, the editor stays open on the new draft and the Versions toggle waits for a real id', async () => {
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(newDraft());
    expect(screen.queryByTitle('Version history')).toBeNull();
    const titled = editor().value.replace('Title:', 'Title: Kept Open');
    type(titled);
    // The first change wrote the file at once; the editor stays open on it.
    await waitFor(() => expect(songwriter.createDraft).toHaveBeenCalledWith(titled));
    await act(async () => { fireEvent.click(screen.getByTitle('Preview only')); });
    expect(screen.getByTitle('Show editor')).toBeTruthy();
  });

  it('uses live tokens, not green palette classes, for saved catalog draft badges', () => {
    songwriter.drafts = [firestoreDraft({ catalogStatus: 'saved', title: 'Published Tune' })];
    render(<BrowserRouter><SongwriterView onViewSong={vi.fn()} /></BrowserRouter>);

    const badge = screen.getByRole('button', { name: 'In Catalog' });
    expect(badge.classList.contains('bg-live-tint')).toBe(true);
    expect(badge.classList.contains('hover:ring-1')).toBe(true);
    expect(badge.classList.contains('hover:ring-live')).toBe(true);
    expect(badge.classList.contains('hover:bg-live-line')).toBe(false);
    expect([...badge.classList].some((cls) => cls.includes('green-'))).toBe(false);
  });
});

describe('SongwriterView Move to Drive (#481)', () => {
  it('offers the move on an unsaved Firestore draft while connected and reports success', async () => {
    songwriter.drafts = [firestoreDraft()];
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Move to Drive' }));
    await waitFor(() => expect(songwriter.moveDraftToDrive).toHaveBeenCalledWith('fs-1'));
    expect(await screen.findByText(/Moved to your Google Drive/)).toBeTruthy();
  });

  it('does not offer the move on a catalog-saved draft, a Drive draft, or while not connected', () => {
    songwriter.drafts = [
      firestoreDraft({ id: 'a', catalogStatus: 'saved', catalogTitle: 'Firestore Tune' }),
      firestoreDraft({ id: 'b', source: 'drive', title: 'Drive Tune' }),
    ];
    const { unmount } = render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    expect(screen.queryByRole('button', { name: 'Move to Drive' })).toBeNull();
    unmount();

    storage.status = 'error';
    songwriter.drafts = [firestoreDraft()];
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    expect(screen.queryByRole('button', { name: 'Move to Drive' })).toBeNull();
  });

  it('a failed move says the draft is still in MusicForge', async () => {
    songwriter.moveDraftToDrive.mockRejectedValueOnce(new Error('quota'));
    songwriter.drafts = [firestoreDraft()];
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Move to Drive' }));
    expect(await screen.findByText(/still saved in MusicForge/)).toBeTruthy();
  });

  // #484 review: the Drive create succeeded but deleting the old Firestore
  // draft failed, so the user genuinely has two copies now — the message
  // must say that, not the plain success text, and the view must still
  // switch to the new Drive draft since that part did work.
  it('a leftover duplicate after a partial move says so, and still switches to the Drive draft', async () => {
    songwriter.moveDraftToDrive.mockResolvedValueOnce({ id: 'drv-9', duplicateLeftBehind: true });
    songwriter.drafts = [firestoreDraft()];
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Move to Drive' }));
    expect(await screen.findByText(/could not be deleted/)).toBeTruthy();
    expect(await screen.findByText(/two copies/)).toBeTruthy();
  });

  // #484 smoke: the button itself must not be tappable a second time while
  // a move is still in flight — this is the view-layer half of the guard
  // (the context's own de-dup is covered separately).
  it('Move to Drive is disabled and reads Moving… while the move is in flight', async () => {
    let resolveMove!: (r: { id: string; duplicateLeftBehind: boolean }) => void;
    songwriter.moveDraftToDrive.mockImplementationOnce(() => new Promise((resolve) => { resolveMove = resolve; }));
    songwriter.drafts = [firestoreDraft()];
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);

    const button = screen.getByRole('button', { name: 'Move to Drive' });
    fireEvent.click(button);

    const movingButton = await screen.findByRole('button', { name: 'Moving…' });
    expect((movingButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(movingButton);
    expect(songwriter.moveDraftToDrive).toHaveBeenCalledTimes(1);

    await act(async () => { resolveMove({ id: 'drv-9', duplicateLeftBehind: false }); await Promise.resolve(); });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Moving…' })).toBeNull());
  });
});
