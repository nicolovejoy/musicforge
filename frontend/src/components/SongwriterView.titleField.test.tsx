// @vitest-environment jsdom
//
// #984: the title field above the SongForge editor. The chart text is the one
// source of the title: the field shows the Title: line and writes it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import type { SongwriterDraft } from '@/types/songwriter';
import { SONGFORGE_TITLE_COPY } from './songforgeTitleCopy';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }
beforeEach(() => { vi.stubGlobal('ResizeObserver', MockResizeObserver); });

vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u', email: 'someone@example.com' } }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: { displayName: 'Pat Example' } }) }));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({ status: 'connected', connect: vi.fn(async () => {}), mutate: vi.fn() }),
}));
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

import { SongwriterView } from './SongwriterView';

// A tester's draft from the issue: the whole first line typed over.
const TYPED_OVER = 'Pat test\n\nAuthor: Pat Example\nKey: C\nTempo: 120\nTime: 4/4\n\n[1]\n| C | Am | F | G |\n';

function draft(over: Partial<SongwriterDraft> = {}): SongwriterDraft {
  return {
    id: 'fs-1', ownerId: 'u', title: 'Untitled', source: 'firestore', content: TYPED_OVER,
    catalogStatus: 'draft', createdAt: new Date('2026-11-16T00:00:00Z'), updatedAt: new Date('2026-11-16T00:00:00Z'), ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  songwriter.drafts = [];
  window.history.replaceState({}, '', '/songforge');
});

const view = () => render(<BrowserRouter><SongwriterView /></BrowserRouter>);
const openNew = () => fireEvent.click(screen.getAllByRole('button', { name: /New Draft/ })[0]);
const field = () => screen.getByRole('textbox', { name: SONGFORGE_TITLE_COPY.fieldLabel }) as HTMLInputElement;
const editor = () => screen.getByPlaceholderText(/Title: My Song/) as HTMLTextAreaElement;
const typeTitle = (value: string) => fireEvent.change(field(), { target: { value } });
const typeText = (value: string) => fireEvent.change(editor(), { target: { value } });
const hint = () => screen.queryByText(SONGFORGE_TITLE_COPY.noTitleLine);

describe('SongForge title field (#984)', () => {
  it('a new draft shows an empty field, and no hint while the Title: line is there', () => {
    view();
    openNew();
    expect(field().value).toBe('');
    expect(field().placeholder).toBe(SONGFORGE_TITLE_COPY.placeholder);
    expect(hint()).toBeNull();
  });

  it('typing in the field writes the Title: line of the text', () => {
    view();
    openNew();
    typeTitle('Pat test');
    expect(editor().value).toMatch(/^Title: Pat test\nAuthor: Pat Example\nKey: C\n/);
    expect(field().value).toBe('Pat test');
  });

  it('a title with a colon goes into the text whole', () => {
    view();
    openNew();
    typeTitle('Day One: The Return');
    expect(editor().value.split('\n')[0]).toBe('Title: Day One: The Return');
    expect(field().value).toBe('Day One: The Return');
  });

  it('a space typed at the end of the field stays while typing goes on', () => {
    view();
    openNew();
    typeTitle('Pat ');
    expect(field().value).toBe('Pat ');
    expect(editor().value.split('\n')[0]).toBe('Title: Pat');
    typeTitle('Pat t');
    expect(field().value).toBe('Pat t');
  });

  it('editing the Title: line in the text updates the field', () => {
    view();
    openNew();
    typeTitle('First');
    typeText(editor().value.replace('Title: First', 'Title: Second'));
    expect(field().value).toBe('Second');
  });

  it('a field title is a title entry: Back creates the draft with it', async () => {
    view();
    openNew();
    typeTitle('Smoke 984');
    const written = editor().value;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Back/ })); });
    await waitFor(() => expect(songwriter.createDraft).toHaveBeenCalledWith(written));
    expect(written).toMatch(/^Title: Smoke 984\n/);
  });

  it('a chart with no Title: line says so, and names the field', () => {
    songwriter.drafts = [draft()];
    view();
    fireEvent.click(screen.getByText('Untitled'));
    expect(field().value).toBe('');
    expect(hint()).not.toBeNull();
    // The hint describes the field for a screen reader.
    expect(field().getAttribute('aria-describedby')).toBe(hint()!.id);
  });

  it('typing in the field adds the Title: line as the first line, and the hint goes', () => {
    songwriter.drafts = [draft()];
    view();
    fireEvent.click(screen.getByText('Untitled'));
    typeTitle('Pat test');
    expect(editor().value).toBe(`Title: Pat test\n${TYPED_OVER}`);
    expect(hint()).toBeNull();
    expect(field().getAttribute('aria-describedby')).toBeNull();
  });

  it('deleting the Title: line in the text brings the hint back', () => {
    view();
    openNew();
    expect(hint()).toBeNull();
    typeText(TYPED_OVER);
    expect(hint()).not.toBeNull();
    expect(field().value).toBe('');
  });

  it('clearing the field leaves an empty Title: line, not a missing one', () => {
    songwriter.drafts = [draft({ title: 'Named', content: `Title: Named\n${TYPED_OVER}` })];
    view();
    fireEvent.click(screen.getByText('Named'));
    expect(field().value).toBe('Named');
    typeTitle('');
    expect(editor().value).toBe(`Title:\n${TYPED_OVER}`);
    expect(hint()).toBeNull();
  });

  it('the field is part of the editor: Preview hides it', () => {
    view();
    openNew();
    fireEvent.click(screen.getByTitle('Preview only'));
    expect(screen.queryByRole('textbox', { name: SONGFORGE_TITLE_COPY.fieldLabel })).toBeNull();
  });
});
