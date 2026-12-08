// @vitest-environment happy-dom
//
// The Setlists page titles itself like Settings, History and Song Forge, and
// its two actions are small. Their accessible names are the ones the e2e
// specs select, so they are pinned here too.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { SetlistManager } from './SetlistManager';

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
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
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [], loaded: true }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));

afterEach(cleanup);

function renderManager() {
  return render(<SetlistManager onSelectSetlist={vi.fn()} shelf={[]} shelfReady />);
}

describe('SetlistManager header', () => {
  it('has a page title in the common style', () => {
    renderManager();
    const title = screen.getByRole('heading', { name: 'Setlists' });
    expect(title.className).toBe('text-xl font-bold text-ink-hover');
  });

  it('keeps the two action names and a 44 px phone height at the small size', () => {
    renderManager();
    const create = screen.getByRole('button', { name: 'Create New Setlist' });
    const imp = screen.getByRole('button', { name: 'Import setlist' });
    for (const b of [create, imp]) {
      expect(b.className).toContain('h-9');
      expect(b.className).toContain('max-md:h-11');
    }
  });

  it('names the setlist-file button "Import setlist" exactly, so it shares no name with the menu bar\'s Import', () => {
    renderManager();
    expect(screen.getByRole('button', { name: 'Import setlist' }).textContent).toBe('Import setlist');
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
  });

  it('shows "New" on the create button while its accessible name stays Create New Setlist', () => {
    renderManager();
    const create = screen.getByRole('button', { name: 'Create New Setlist' });
    expect(create.textContent).toBe('New');
    expect(create.getAttribute('aria-label')).toContain(create.textContent!);
  });

  it('keeps the title and the two actions on one line, with no wrapping row', () => {
    renderManager();
    const header = screen.getByRole('heading', { name: 'Setlists' }).parentElement!;
    expect(header.className).not.toContain('flex-wrap');
    expect(header.className).toContain('items-center');
  });

  it('keeps the title while the create form is open, and the actions give way to it', () => {
    renderManager();
    fireEvent.click(screen.getByRole('button', { name: 'Create New Setlist' }));
    expect(screen.getByRole('heading', { name: 'Setlists' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Import setlist' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy();
  });
});
