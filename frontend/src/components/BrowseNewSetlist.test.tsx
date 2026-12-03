// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { INSTRUMENTS, type Instrument, type SongSummary } from '@/types/catalog';
import type { SetlistItem } from '@/types/setlist';

const h = vi.hoisted(() => ({
  create: vi.fn<(name: string, items: SetlistItem[]) => Promise<string>>(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ createSetlistFromItems: h.create }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null, setPreferredVersion: vi.fn() }) }));

import { BrowseNewSetlist } from './BrowseNewSetlist';

const PIANO = INSTRUMENTS.find((i) => i.id === 'piano') as Instrument;

const row = (title: string, extra: Record<string, unknown> = {}): SongSummary =>
  ({ title, default_key: 'c', ...extra }) as unknown as SongSummary;

const SONGS = [
  row('Moon River', { song_id: 'id-river' }),
  row('Blue Moon', { song_id: 'id-blue-old' }),
  // Same title twice: one song, two versions. Browse shows one row for it, the preferred version: a tie in
  // the ranking keeps list order, so the first (chart import Phase 3).
  row('Blue Moon', { song_id: 'id-blue' }),
  row('No Moon'),
];

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname}|{JSON.stringify(location.state)}</div>;
}

function mount(props: Partial<Parameters<typeof BrowseNewSetlist>[0]> = {}) {
  return render(
    <MemoryRouter initialEntries={['/browse']}>
      <Routes>
        <Route path="*" element={<><BrowseNewSetlist songs={SONGS} searchQuery="moon" publicDomainOnly={false} instrument={PIANO} {...props} /><Where /></>} />
      </Routes>
    </MemoryRouter>
  );
}

const openForm = () => fireEvent.click(screen.getByRole('button', { name: 'New setlist from these 3 songs' }));
const nameField = () => screen.getByLabelText('Setlist name') as HTMLInputElement;
const createButton = () => screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement;

beforeEach(() => {
  h.create.mockReset();
  h.create.mockResolvedValue('new-id');
});

afterEach(cleanup);

describe('BrowseNewSetlist (#943)', () => {
  it('counts the rows on screen, with same-titled rows as one', () => {
    mount();
    expect(screen.getByRole('button', { name: 'New setlist from these 3 songs' })).toBeTruthy();
  });

  it('renders nothing on the whole list', () => {
    mount({ searchQuery: '' });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows with the public-domain filter alone, and the name starts empty', () => {
    mount({ searchQuery: '', publicDomainOnly: true });
    openForm();
    expect(nameField().value).toBe('');
    expect(createButton().disabled).toBe(true);
  });

  it('opens a name form in place, starting with the search text', () => {
    mount({ searchQuery: ' moon ' });
    openForm();
    expect(nameField().value).toBe('moon');
    expect(document.activeElement).toBe(nameField());
    expect(screen.queryByRole('button', { name: 'New setlist from these 3 songs' })).toBeNull();
    expect(createButton().disabled).toBe(false);
  });

  it('disables Create while the name is blank', () => {
    mount();
    openForm();
    fireEvent.change(nameField(), { target: { value: '   ' } });
    expect(createButton().disabled).toBe(true);
    fireEvent.submit(nameField().closest('form')!);
    expect(h.create).not.toHaveBeenCalled();
  });

  it('Cancel and Escape both close the form without creating', () => {
    mount();
    openForm();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Setlist name')).toBeNull();

    openForm();
    fireEvent.keyDown(nameField(), { key: 'Escape' });
    expect(screen.queryByLabelText('Setlist name')).toBeNull();
    expect(screen.getByRole('button', { name: 'New setlist from these 3 songs' })).toBeTruthy();
    expect(h.create).not.toHaveBeenCalled();
  });

  it('creates from the shown rows in the shown order and opens the setlist with no route state', async () => {
    mount();
    openForm();
    fireEvent.change(nameField(), { target: { value: '  Moon songs ' } });
    fireEvent.click(createButton());

    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/setlist/new-id|null'));
    expect(h.create).toHaveBeenCalledTimes(1);
    const [name, items] = h.create.mock.calls[0];
    expect(name).toBe('Moon songs');
    expect(items.map((i) => [i.songTitle, i.songID, i.position])).toEqual([
      ['Moon River', 'id-river', 0],
      ['Blue Moon', 'id-blue-old', 1],
      ['No Moon', undefined, 2],
    ]);
    expect(items.every((i) => i.rendition?.concertKey === '' && i.rendition?.octaveOffset === 0)).toBe(true);
  });

  it('a rejected create shows one line, keeps the form and does not navigate', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.create.mockRejectedValue(new Error('permission-denied'));
    mount();
    openForm();
    fireEvent.click(createButton());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('The setlist was not created. Try again.');
    expect(nameField().value).toBe('moon');
    expect(createButton().disabled).toBe(false);
    expect(screen.getByTestId('where').textContent).toBe('/browse|null');
    vi.restoreAllMocks();
  });

  describe('a create that resolves late', () => {
    const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
    function hold() {
      let resolve!: (id: string) => void;
      let reject!: (err: unknown) => void;
      h.create.mockReturnValue(new Promise<string>((res, rej) => { resolve = res; reject = rej; }));
      return { resolve: (id: string) => resolve(id), reject: (err: unknown) => reject(err) };
    }
    const tree = (searchQuery: string) => (
      <MemoryRouter initialEntries={['/browse']}>
        <Routes>
          <Route path="*" element={<><BrowseNewSetlist songs={SONGS} searchQuery={searchQuery} publicDomainOnly={false} instrument={PIANO} /><Where /></>} />
        </Routes>
      </MemoryRouter>
    );

    it('does not navigate once the offer has gone away', async () => {
      const held = hold();
      const { rerender } = render(tree('moon'));
      openForm();
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      // The search is cleared: the offer unmounts, the location probe stays.
      rerender(tree(''));
      expect(screen.queryByLabelText('Setlist name')).toBeNull();

      held.resolve('late-id');
      await flush();

      expect(screen.getByTestId('where').textContent).toBe('/browse|null');
    });

    it('Cancel works while the create is pending, and the late create does not navigate', async () => {
      const held = hold();
      mount();
      openForm();
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      const cancel = screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement;
      expect(cancel.disabled).toBe(false);
      fireEvent.click(cancel);
      expect(screen.queryByLabelText('Setlist name')).toBeNull();

      held.resolve('late-id');
      await flush();

      expect(screen.getByTestId('where').textContent).toBe('/browse|null');
      expect(screen.getByRole('button', { name: 'New setlist from these 3 songs' })).toBeTruthy();
    });

    it('Escape works while the create is pending, and a late failure shows nothing on a reopened form', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const held = hold();
      mount();
      openForm();
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      fireEvent.keyDown(nameField(), { key: 'Escape' });
      expect(screen.queryByLabelText('Setlist name')).toBeNull();

      openForm();
      held.reject(new Error('unavailable'));
      await flush();

      expect(screen.queryByRole('alert')).toBeNull();
      expect(createButton().disabled).toBe(false);
      expect(screen.getByTestId('where').textContent).toBe('/browse|null');
      vi.restoreAllMocks();
    });

    it('an abandoned create does not navigate when a second one is pending; the second one does', async () => {
      const first = hold();
      mount();
      openForm();
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      const second = hold();
      openForm();
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      first.resolve('first-id');
      await flush();
      expect(screen.getByTestId('where').textContent).toBe('/browse|null');

      second.resolve('second-id');
      await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/setlist/second-id|null'));
    });
  });

  it('says it is creating while the create is pending', () => {
    h.create.mockReturnValue(new Promise<string>(() => {}));
    mount();
    openForm();
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    const busy = screen.getByRole('button', { name: 'Creating…' }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
  });

  it('returns focus to the button after Cancel and after Escape', () => {
    mount();
    openForm();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New setlist from these 3 songs' }));

    openForm();
    fireEvent.keyDown(nameField(), { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New setlist from these 3 songs' }));
  });

  it('does not create twice while a create is in flight', async () => {
    let resolve!: (id: string) => void;
    h.create.mockReturnValue(new Promise<string>((r) => { resolve = r; }));
    mount();
    openForm();
    fireEvent.click(createButton());
    fireEvent.submit(nameField().closest('form')!);
    expect(h.create).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('button', { name: /^Creat/ }) as HTMLButtonElement).disabled).toBe(true);
    resolve('new-id');
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('/setlist/new-id'));
  });
});
