// @vitest-environment jsdom
//
// #947: "Remove from catalog" on a SongForge row. The row goes back to a
// draft when the catalog no longer holds the song, including when the song
// was already gone before the tap (the route answers 404 then).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import type { SongwriterDraft } from '@/types/songwriter';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }

vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u', email: 'someone@example.com' } }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: { displayName: 'Nico' } }) }));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({
    status: 'disconnected', remembered: false, reconnectNeeded: false, version: 0, error: null,
    restore: vi.fn(async () => false), connect: vi.fn(async () => {}), disconnect: vi.fn(), store: null, mutate: vi.fn(),
  }),
}));

const api = vi.hoisted(() => ({ saveToCatalog: vi.fn(), unpublishSong: vi.fn() }));
vi.mock('@/services/api', () => ({ api }));
const service = vi.hoisted(() => ({ updateDraftCatalogStatus: vi.fn(async () => {}) }));
vi.mock('@/services/songwriterFirestoreService', () => ({
  updateDraftCatalogStatus: service.updateDraftCatalogStatus, updateDraftDisplayKey: vi.fn(async () => {}),
  createDraftVersion: vi.fn(async () => {}), subscribeToDraftVersions: vi.fn(() => () => {}), restoreDraftVersion: vi.fn(async () => {}),
}));
vi.mock('@/services/setlistFirestoreService', () => ({ upsertMyCompositions: vi.fn() }));

const songwriter = vi.hoisted(() => ({
  drafts: [] as SongwriterDraft[], loading: false,
  createDraft: vi.fn(async () => 'new-1'), deleteDraft: vi.fn(async () => {}), updateContent: vi.fn(async () => {}),
  sourceOf: vi.fn(() => 'firestore' as const), moveDraftToDrive: vi.fn(),
}));
vi.mock('@/contexts/SongwriterContext', () => ({ useSongwriter: () => songwriter }));

import { SongwriterView } from './SongwriterView';

const PUBLISHED: SongwriterDraft = {
  id: 'fs-1', ownerId: 'u', title: 'Smoke Lane 2', source: 'firestore',
  content: 'Title: Smoke Lane 2\nKey: C\nTempo: 120\nTime: 4/4\n\n[1]\n| C | G |',
  catalogStatus: 'saved', catalogTitle: 'Smoke Lane 2',
  createdAt: new Date('2026-11-13T00:00:00Z'), updatedAt: new Date('2026-11-13T00:00:00Z'),
};

function httpError(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  songwriter.drafts = [PUBLISHED];
  api.unpublishSong.mockReset().mockResolvedValue({ success: true });
  window.history.replaceState({}, '', '/songforge');
});

const tapRemove = async () => {
  render(<BrowserRouter><SongwriterView /></BrowserRouter>);
  await act(async () => { fireEvent.click(screen.getByTitle('Remove from catalog')); });
};

const twoTapDelete = async () => {
  render(<BrowserRouter><SongwriterView /></BrowserRouter>);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete draft' })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tap again to delete' })); });
};

const RESET =['fs-1', 'draft', { catalogTitle: undefined, savedAt: undefined }];

describe('SongwriterView + Remove from catalog (#947)', () => {
  it('unpublishes by the catalog title, then puts the row back to a draft', async () => {
    await tapRemove();
    expect(api.unpublishSong).toHaveBeenCalledWith('Smoke Lane 2');
    await waitFor(() => expect(service.updateDraftCatalogStatus).toHaveBeenCalledWith(...RESET));
  });

  it('a song already gone from the catalog (404) still puts the row back to a draft', async () => {
    api.unpublishSong.mockRejectedValue(httpError('Song not found: Smoke Lane 2', 404));
    await tapRemove();
    await waitFor(() => expect(service.updateDraftCatalogStatus).toHaveBeenCalledWith(...RESET));
  });

  it('any other failure leaves the row as it is', async () => {
    api.unpublishSong.mockRejectedValue(httpError('You can only unpublish your own songs', 403));
    await tapRemove();
    await act(async () => { await Promise.resolve(); });
    expect(service.updateDraftCatalogStatus).not.toHaveBeenCalled();
  });

  it('a declined confirm does nothing', async () => {
    vi.stubGlobal('confirm', vi.fn(() => false));
    await tapRemove();
    expect(api.unpublishSong).not.toHaveBeenCalled();
    expect(service.updateDraftCatalogStatus).not.toHaveBeenCalled();
  });

  it('deleting a published draft whose song is already gone from the catalog (404) still deletes the draft', async () => {
    api.unpublishSong.mockRejectedValue(httpError('Song not found: Smoke Lane 2', 404));
    await twoTapDelete();
    await waitFor(() => expect(songwriter.deleteDraft).toHaveBeenCalledWith('fs-1'));
  });

  it('deleting a published draft stops when the unpublish fails for any other reason', async () => {
    api.unpublishSong.mockRejectedValue(httpError('Firestore not available', 503));
    await twoTapDelete();
    await act(async () => { await Promise.resolve(); });
    expect(api.unpublishSong).toHaveBeenCalled();
    expect(songwriter.deleteDraft).not.toHaveBeenCalled();
  });
});
