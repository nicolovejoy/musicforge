// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { TopNav } from './TopNav';
import type { GrooveSyncSessionMenuProps } from './GrooveSyncSessionMenu';
import navCopy from '@/content/nav.json';

describe('TopNav', () => {
  const followerSession = (onRow = vi.fn()): GrooveSyncSessionMenuProps => ({
    state: 'following',
    rows: [{ kind: 'return', label: 'Return to session' }, { kind: 'leave', label: 'Leave session' }],
    onRow,
  });

  // #179: the session control took the Return pill's place (#825) and keeps
  // its size and colours: live tokens, no green palette classes, 44px (#554).
  it('draws the session control with the Return pill\'s classes', () => {
    render(
      <BrowserRouter>
        <TopNav session={followerSession()} />
      </BrowserRouter>,
    );
    const button = screen.getByRole('button', { name: 'Groove Sync session' });
    expect(button.className).toBe(
      'flex items-center gap-1.5 px-2 md:px-3 py-1.5 min-h-[44px] bg-live-tint border border-live-line hover:border-live rounded-full text-live transition-colors',
    );
    expect(button.parentElement?.className).toBe('relative shrink-0 ml-1 mr-1 md:mr-2');
    expect(button.textContent).toBe('Following');
    expect([...button.classList].some((cls) => cls.includes('green-'))).toBe(false);
  });

  it('opens its rows on a tap only, runs the tapped row and closes', () => {
    const onRow = vi.fn();
    render(
      <BrowserRouter>
        <TopNav session={followerSession(onRow)} />
      </BrowserRouter>,
    );
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Groove Sync session' }));
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['Return to session', 'Leave session']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Leave session' }));
    expect(onRow).toHaveBeenCalledWith({ kind: 'leave', label: 'Leave session' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes its rows on Escape and on a press outside, and reports open and closed', () => {
    const onOpenChange = vi.fn();
    render(
      <BrowserRouter>
        <TopNav session={{ ...followerSession(), onOpenChange }} />
      </BrowserRouter>,
    );
    const button = screen.getByRole('button', { name: 'Groove Sync session' });
    fireEvent.click(button);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('shuts its rows when the follower view comes up, and they stay shut after it goes', () => {
    const onOpenChange = vi.fn();
    const session = { ...followerSession(), onOpenChange };
    const nav = (covered: boolean) => (
      <BrowserRouter>
        <TopNav session={{ ...session, covered }} />
      </BrowserRouter>
    );
    const { rerender } = render(nav(false));
    fireEvent.click(screen.getByRole('button', { name: 'Groove Sync session' }));
    expect(screen.queryByRole('menu')).not.toBeNull();
    rerender(nav(true));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    rerender(nav(false));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  // On a page the pill is the offer to follow (the floating capsule shows
  // only over a chart): filled in the accent, naming the one leader, cut
  // short when the name is long. A tap opens the rows; it does not follow.
  it('draws an offer in the accent with the leader\'s name, and a tap opens its rows without following', () => {
    const onRow = vi.fn();
    const follow = { kind: 'follow' as const, label: 'Follow Eric', session: {} as never };
    render(
      <BrowserRouter>
        <TopNav session={{ state: 'offer', rows: [follow], onRow }} />
      </BrowserRouter>,
    );
    const button = screen.getByRole('button', { name: 'Follow Eric' });
    expect(button.className).toBe(
      'flex items-center gap-1.5 px-2 md:px-3 py-1.5 min-h-[44px] bg-accent-strong border border-accent-strong hover:bg-accent-press rounded-full text-on-accent transition-colors',
    );
    expect(button.textContent).toBe('Follow Eric');
    expect(button.querySelector('span')?.className).toBe('text-xs font-medium hidden md:inline-block max-w-[8rem] truncate');
    fireEvent.click(button);
    expect(onRow).not.toHaveBeenCalled();
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(['Follow Eric']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Follow Eric' }));
    expect(onRow).toHaveBeenCalledWith(follow);
  });

  it('reads Follow for two or more leaders', () => {
    const rows = ['Eric', 'Ana'].map((n) => ({ kind: 'follow' as const, label: `Follow ${n}`, session: {} as never }));
    render(
      <BrowserRouter>
        <TopNav session={{ state: 'offer', rows, onRow: vi.fn() }} />
      </BrowserRouter>,
    );
    expect(screen.getByRole('button', { name: 'Follow a leader' }).textContent).toBe('Follow');
  });

  it('says Leading for a leader, and draws nothing with no session', () => {
    const { unmount } = render(
      <BrowserRouter>
        <TopNav session={{ state: 'leading', rows: [{ kind: 'stop', label: 'Stop Sharing' }], onRow: vi.fn() }} />
      </BrowserRouter>,
    );
    expect(screen.getByRole('button', { name: 'Groove Sync session' }).textContent).toBe('Leading');
    unmount();
    render(
      <BrowserRouter>
        <TopNav session={null} />
      </BrowserRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Groove Sync session' })).toBeNull();
  });

  it('gives the Band QR button a 44px minimum tap height', () => {
    render(
      <BrowserRouter>
        <TopNav onShowBandQR={vi.fn()} />
      </BrowserRouter>,
    );

    const button = screen.getByRole('button', { name: 'Show band join QR' });
    expect(button.classList.contains('min-h-[44px]')).toBe(true);
  });

  // #635: with both controls up, the Band QR button yields to the Return pill
  // below md (hidden md:flex) so the row fits a 375px phone; alone it is
  // always visible.
  it('hides the Band QR button below md while the session control is up', () => {
    const { container, unmount } = render(
      <BrowserRouter>
        <TopNav session={followerSession()} onShowBandQR={vi.fn()} />
      </BrowserRouter>,
    );
    const both = within(container).getByRole('button', { name: 'Show band join QR' });
    expect(both.classList.contains('hidden')).toBe(true);
    expect(both.classList.contains('md:flex')).toBe(true);
    expect(within(container).getByRole('button', { name: 'Groove Sync session' })).toBeTruthy();
    unmount();

    const { container: alone } = render(
      <BrowserRouter>
        <TopNav onShowBandQR={vi.fn()} />
      </BrowserRouter>,
    );
    const qr = within(alone).getByRole('button', { name: 'Show band join QR' });
    expect(qr.classList.contains('hidden')).toBe(false);
    expect(qr.classList.contains('flex')).toBe(true);
  });

  it('gives every nav tab a 44px minimum tap height', () => {
    render(
      <BrowserRouter>
        <TopNav />
      </BrowserRouter>,
    );

    const home = screen.getByRole('link', { name: 'Home' });
    expect(home.classList.contains('min-h-[44px]')).toBe(true);
  });

  it('reads Settings as the current tab on /about, since About is reached from Settings', () => {
    render(
      <MemoryRouter initialEntries={['/about']}>
        <TopNav />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Settings' }).classList.contains('text-accent')).toBe(true);
    expect(screen.getByRole('link', { name: 'Home' }).classList.contains('text-accent')).toBe(false);
    expect(screen.queryByRole('link', { name: 'About' })).toBeNull();
  });

  it.each(['/about', '/about/', '/settings'])(
    'marks only Settings aria-current="page" on %s, so a screen reader hears the current tab',
    (path) => {
      render(
        <MemoryRouter initialEntries={[path]}>
          <TopNav />
        </MemoryRouter>,
      );

      expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
      for (const name of ['Home', 'Setlists', 'History', 'Forge Songs']) {
        expect(screen.getByRole('link', { name }).hasAttribute('aria-current')).toBe(false);
      }
    },
  );

  it('lists five tabs, in order, and no Browse (#1019); the tab list is still five links with Import set', () => {
    render(<MemoryRouter initialEntries={['/']}><TopNav onUploadPdf={vi.fn()} /></MemoryRouter>);
    const names = within(screen.getByRole('navigation')).getAllByRole('link').map((a) => a.getAttribute('aria-label'));
    expect(names).toEqual(['Home', 'Setlists', 'History', 'Forge Songs', 'Settings']);
  });

  it('draws Import in the menu bar, outside the tabs, named and titled, and calls onUploadPdf (#1019)', () => {
    const onUploadPdf = vi.fn();
    render(<MemoryRouter initialEntries={['/']}><TopNav onUploadPdf={onUploadPdf} /></MemoryRouter>);
    const button = screen.getByRole('button', { name: 'Import' });
    expect(screen.getAllByRole('button', { name: 'Import' })).toHaveLength(1);
    expect(button.getAttribute('title')).toBe('Import a PDF or a MusicXML file from this device to your own charts');
    expect(button.getAttribute('title')).toBe(navCopy.upload.title);
    expect(within(screen.getByRole('navigation')).queryByRole('button', { name: 'Import' })).toBeNull();
    expect(button.classList.contains('min-h-[44px]')).toBe(true);
    fireEvent.click(button);
    expect(onUploadPdf).toHaveBeenCalledTimes(1);
  });

  it('its tooltip says it connects Drive first when uploadNeedsDrive', () => {
    render(<MemoryRouter initialEntries={['/']}><TopNav onUploadPdf={vi.fn()} uploadNeedsDrive /></MemoryRouter>);
    const title = screen.getByRole('button', { name: 'Import' }).getAttribute('title');
    expect(title).toBe('Connect Google Drive, then import a PDF or a MusicXML file from this device to your own charts');
    expect(title).toBe(navCopy.upload.needsDriveTitle);
  });

  it('no onUploadPdf, no button', () => {
    render(<MemoryRouter initialEntries={['/']}><TopNav /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
  });

  it('marks Home current on the catalog address', () => {
    render(<MemoryRouter initialEntries={['/browse']}><TopNav /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBe('page');
  });

  // Final review I3: at 390px the 8px gap pushed the row past the nav with
  // Band QR or Return showing; the no-horizontal-scroll rule wins, so the
  // gap is 4px everywhere (measured in e2e/nav-phone-width.spec.ts).
  it('gives the tab row a 4px gap, the widest that fits at 390', () => {
    render(
      <BrowserRouter>
        <TopNav />
      </BrowserRouter>,
    );

    const home = screen.getByRole('link', { name: 'Home' });
    const nav = home.closest('nav');
    expect(nav?.classList.contains('gap-1')).toBe(true);
    expect(nav?.classList.contains('gap-2')).toBe(false);
  });
});
