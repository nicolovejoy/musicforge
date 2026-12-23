// @vitest-environment jsdom
//
// SongForge says where a chart goes and who sees it: a line under the toolbar
// before the save, a confirmation after one that succeeded. Mounted at
// SongwriterView, the component that owns both.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import type { SongwriterDraft } from '@/types/songwriter';
import copy from '@/content/songforge.json';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }

vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u', email: 'someone@example.com' }, needsEmailConfirmation: false }),
}));
const profile = vi.hoisted(() => ({ value: { displayName: 'Nico', groups: ['band-1'], lastUsedGroupId: 'band-1' } as { displayName: string; groups: string[]; lastUsedGroupId?: string } }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: profile.value }) }));

const driveStore = vi.hoisted(() => ({
  listCharts: vi.fn(async () => [] as unknown[]),
  saveBarstockChart: vi.fn(async () => ({ id: 'chart-1' })),
  setDraftCatalogStatus: vi.fn(async () => {}),
}));
const storage = vi.hoisted(() => ({
  status: 'connected', remembered: true, reconnectNeeded: false, version: 0, error: null,
  restore: vi.fn(async () => false), connect: vi.fn(async () => {}), disconnect: vi.fn(), store: null,
  mutate: vi.fn(),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));

const api = vi.hoisted(() => ({ saveToCatalog: vi.fn(async () => ({})), unpublishSong: vi.fn() }));
vi.mock('@/services/api', () => ({ api }));
vi.mock('@/services/songwriterFirestoreService', () => ({
  updateDraftCatalogStatus: vi.fn(async () => {}), updateDraftDisplayKey: vi.fn(async () => {}),
  createDraftVersion: vi.fn(async () => {}), subscribeToDraftVersions: vi.fn(() => () => {}), restoreDraftVersion: vi.fn(async () => {}),
}));
const upsertMyCompositions = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/services/setlistFirestoreService', () => ({ upsertMyCompositions }));

const songwriter = vi.hoisted(() => ({
  drafts: [] as SongwriterDraft[], loading: false,
  createDraft: vi.fn(async () => 'new-1'), deleteDraft: vi.fn(async () => {}), updateContent: vi.fn(async () => {}),
  sourceOf: vi.fn(() => 'firestore' as const), moveDraftToDrive: vi.fn(),
}));
vi.mock('@/contexts/SongwriterContext', () => ({ useSongwriter: () => songwriter }));

import { SongwriterView } from './SongwriterView';

const CONTENT = 'Title: New Tune\nKey: F\nTempo: 120\nTime: 4/4\n\n[1]\n| F | C |';
function draftOf(over: Partial<SongwriterDraft> = {}): SongwriterDraft {
  return {
    id: 'd-1', ownerId: 'u', title: 'New Tune', source: 'firestore', content: CONTENT, catalogStatus: 'draft',
    createdAt: new Date('2026-11-26T00:00:00Z'), updatedAt: new Date('2026-11-26T00:00:00Z'), ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  profile.value = { displayName: 'Nico', groups: ['band-1'], lastUsedGroupId: 'band-1' };
  storage.mutate.mockImplementation(async (fn: (s: typeof driveStore) => Promise<void>) => { await fn(driveStore); });
  songwriter.sourceOf.mockReturnValue('firestore');
  window.history.replaceState({}, '', '/songforge');
});

function open(draft: SongwriterDraft, onViewSong?: (t: string) => void) {
  songwriter.drafts = [draft];
  songwriter.sourceOf.mockReturnValue(draft.source as 'firestore');
  render(<BrowserRouter><SongwriterView onViewSong={onViewSong} /></BrowserRouter>);
  fireEvent.click(screen.getByText('New Tune'));
}
const preview = () => fireEvent.click(screen.getByTitle('Preview only'));
const press = async (name: RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

describe('the where line', () => {
  it('shows for a MusicForge draft in the preview, not in the split edit view', () => {
    open(draftOf());
    expect(screen.queryByText(copy.whereLine.catalog.first)).toBeNull();
    preview();
    expect(screen.getByText(copy.whereLine.catalog.first)).toBeTruthy();
    fireEvent.click(screen.getByTitle('Show editor'));
    expect(screen.queryByText(copy.whereLine.catalog.first)).toBeNull();
  });

  it('shows the Drive wording for a Drive draft, and the update wording once saved', () => {
    open(draftOf({ source: 'drive' }));
    preview();
    expect(screen.getByText(copy.whereLine.drive.first)).toBeTruthy();
    cleanup();
    open(draftOf({ source: 'drive', catalogStatus: 'saved' }));
    preview();
    expect(screen.getByText(copy.whereLine.drive.update)).toBeTruthy();
  });

  it('is plain text, not a status region', () => {
    open(draftOf());
    preview();
    expect(screen.getByText(copy.whereLine.catalog.first).closest('[role]')).toBeNull();
  });
});

describe('the where line on a new draft', () => {
  const newDraftInPreview = () => {
    songwriter.drafts = [];
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(screen.getAllByRole('button', { name: /New Draft/ })[0]);
    const box = screen.getByPlaceholderText(/Title: My Song/) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: box.value.replace('Title:', 'Title: Fresh') } });
    preview();
  };

  it('says nothing while the draft has no file yet, so it cannot name a destination it has not chosen', async () => {
    songwriter.createDraft.mockImplementationOnce(() => new Promise(() => {}));
    newDraftInPreview();
    expect(screen.queryByText(copy.whereLine.catalog.first)).toBeNull();
    expect(screen.queryByText(copy.whereLine.drive.first)).toBeNull();
  });

  it('shows the Drive line once the first write has landed the draft in Drive', async () => {
    songwriter.sourceOf.mockReturnValue('drive' as never);
    newDraftInPreview();
    await waitFor(() => expect(screen.getByText(copy.whereLine.drive.first)).toBeTruthy());
    expect(screen.queryByText(copy.whereLine.catalog.first)).toBeNull();
    expect(songwriter.createDraft).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Save to my charts/ })).toBeTruthy();
  });
});

describe('the confirmation', () => {
  it('after a first catalog save by an account with a band, names My Compositions', async () => {
    open(draftOf());
    preview();
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.firstWithSetlist)).toBeTruthy());
    expect(screen.getByText(copy.confirmation.catalog.firstWithSetlist).closest('[role="status"]')).not.toBeNull();
  });

  it('after a first catalog save by an account with no band, leaves the clause out', async () => {
    profile.value = { displayName: 'Nico', groups: [] };
    open(draftOf());
    preview();
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.first)).toBeTruthy());
    expect(screen.queryByText(/My Compositions/)).toBeNull();
  });

  it('after an update, says it was updated', async () => {
    open(draftOf({ catalogStatus: 'saved', catalogTitle: 'New Tune' }));
    preview();
    await press(/Update in Catalog/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.update)).toBeTruthy());
  });

  it('after a Drive save, says it is in the Google Drive and only the author sees it', async () => {
    open(draftOf({ source: 'drive' }));
    preview();
    await press(/Save to my charts/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.drive.first)).toBeTruthy());
    expect(driveStore.saveBarstockChart).toHaveBeenCalled();
  });

  it('shows nothing after a failed catalog save', async () => {
    api.saveToCatalog.mockRejectedValueOnce(new Error('boom'));
    open(draftOf());
    preview();
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText('boom')).toBeTruthy());
    expect(screen.queryByText(/Added to the catalog/)).toBeNull();
  });

  it('shows nothing after a Drive error caught inside the Drive branch', async () => {
    driveStore.saveBarstockChart.mockRejectedValueOnce(new Error('network'));
    open(draftOf({ source: 'drive' }));
    preview();
    await press(/Save to my charts/);
    await waitFor(() => expect(screen.getByText(/Save failed/)).toBeTruthy());
    expect(screen.queryByText(copy.confirmation.drive.first)).toBeNull();
  });

  it('leaves the My Compositions clause out when filing the song there failed', async () => {
    upsertMyCompositions.mockRejectedValueOnce(new Error('rules'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    open(draftOf());
    preview();
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.first)).toBeTruthy());
    expect(screen.queryByText(/My Compositions/)).toBeNull();
    expect(screen.queryByText('rules')).toBeNull();
    expect(console.error).toHaveBeenCalled();
  });

  it('is removed by the next edit, since the text is no longer what was published', async () => {
    open(draftOf());
    preview();
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.firstWithSetlist)).toBeTruthy());
    fireEvent.click(screen.getByTitle('Show editor'));
    expect(screen.getByText(copy.confirmation.catalog.firstWithSetlist)).toBeTruthy();
    const box = screen.getByPlaceholderText(/Title: My Song/) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: box.value + '\n| G | D |' } });
    expect(screen.queryByText(copy.confirmation.catalog.firstWithSetlist)).toBeNull();
  });

  it('sits in a status region that is on the page before it has anything to say', async () => {
    open(draftOf());
    preview();
    const empty = screen.getAllByRole('status').filter((el) => el.textContent === '' && el.children.length === 0);
    expect(empty).toHaveLength(1);
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.firstWithSetlist)).toBeTruthy());
    expect(empty[0].isConnected).toBe(true);
    expect(empty[0].textContent).toContain(copy.confirmation.catalog.firstWithSetlist);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(empty[0].textContent).toBe('');
  });

  it('is removed by Dismiss', async () => {
    open(draftOf());
    preview();
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.firstWithSetlist)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(copy.confirmation.catalog.firstWithSetlist)).toBeNull();
  });

  it('is gone when the editor is closed and opened again', async () => {
    open(draftOf());
    preview();
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.firstWithSetlist)).toBeTruthy());
    fireEvent.click(screen.getByTitle('Show editor'));
    await press(/Back/);
    fireEvent.click(screen.getByText('New Tune'));
    expect(screen.queryByText(copy.confirmation.catalog.firstWithSetlist)).toBeNull();
  });
});

describe('the open button', () => {
  it('reads Open chart for a saved Drive chart', () => {
    open(draftOf({ source: 'drive', catalogStatus: 'saved' }), vi.fn());
    expect(screen.getByRole('button', { name: /Open chart/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /View in Catalog/ })).toBeNull();
  });
  it('reads View in Catalog for a saved MusicForge chart', () => {
    open(draftOf({ catalogStatus: 'saved' }), vi.fn());
    expect(screen.getByRole('button', { name: /View in Catalog/ })).toBeTruthy();
  });
});

describe('the draft list row', () => {
  const rowDraft = (over: Partial<SongwriterDraft>) => {
    songwriter.drafts = [draftOf(over)];
    render(<BrowserRouter><SongwriterView onViewSong={vi.fn()} /></BrowserRouter>);
  };
  it('a saved Drive chart reads In my charts and has no Remove from catalog button', () => {
    rowDraft({ source: 'drive', catalogStatus: 'saved', catalogTitle: 'New Tune' });
    expect(screen.getByRole('button', { name: copy.listBadge.drive })).toBeTruthy();
    expect(screen.queryByText(copy.listBadge.catalog)).toBeNull();
    expect(screen.queryByTitle('Remove from catalog')).toBeNull();
  });
  it('a published MusicForge chart still reads In Catalog and keeps its Remove button', () => {
    rowDraft({ catalogStatus: 'saved', catalogTitle: 'New Tune' });
    expect(screen.getByRole('button', { name: copy.listBadge.catalog })).toBeTruthy();
    expect(screen.getByTitle('Remove from catalog')).toBeTruthy();
  });
  it('the In my charts badge still opens the chart', () => {
    const onViewSong = vi.fn();
    songwriter.drafts = [draftOf({ source: 'drive', catalogStatus: 'saved', catalogTitle: 'New Tune' })];
    render(<BrowserRouter><SongwriterView onViewSong={onViewSong} /></BrowserRouter>);
    fireEvent.click(screen.getByRole('button', { name: copy.listBadge.drive }));
    expect(onViewSong).toHaveBeenCalledWith('New Tune');
  });
});

describe('the confirmation, edge cases', () => {
  it('a first catalog save confirms as a first save even when the draft turns saved while it is in flight', async () => {
    let finish: () => void = () => {};
    api.saveToCatalog.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({}); }));
    songwriter.drafts = [draftOf()];
    const view = render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(screen.getByText('New Tune'));
    preview();
    await press(/Add to Catalog/);
    // The draft list now reports the draft as saved while the save is still in flight.
    songwriter.drafts = [draftOf({ catalogStatus: 'saved', catalogTitle: 'New Tune' })];
    view.rerender(<BrowserRouter><SongwriterView /></BrowserRouter>);
    await act(async () => { finish(); });
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.firstWithSetlist)).toBeTruthy());
    expect(screen.queryByText(copy.confirmation.catalog.update)).toBeNull();
  });

  it('shows no confirmation when the save is refused because the draft could not be saved yet', async () => {
    songwriter.drafts = [];
    songwriter.createDraft.mockRejectedValueOnce(new Error('network down'));
    render(<BrowserRouter><SongwriterView /></BrowserRouter>);
    fireEvent.click(screen.getAllByRole('button', { name: /New Draft/ })[0]);
    const box = screen.getByPlaceholderText(/Title: My Song/) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: box.value.replace('Title:', 'Title: Refused') } });
    preview();
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText('The draft could not be saved yet, so it cannot be published.')).toBeTruthy());
    expect(api.saveToCatalog).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: copy.confirmation.dismiss })).toBeNull();
    expect(screen.queryByText(/Added to the catalog/)).toBeNull();
  });

  it('a successful save followed by a failing one clears the confirmation and shows the error', async () => {
    open(draftOf());
    preview();
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText(copy.confirmation.catalog.firstWithSetlist)).toBeTruthy());
    api.saveToCatalog.mockRejectedValueOnce(new Error('boom'));
    await press(/Add to Catalog/);
    await waitFor(() => expect(screen.getByText('boom')).toBeTruthy());
    expect(screen.queryByText(copy.confirmation.catalog.firstWithSetlist)).toBeNull();
  });
});
