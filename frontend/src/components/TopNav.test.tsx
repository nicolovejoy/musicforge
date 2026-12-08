// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { TopNav } from './TopNav';
import navCopy from '@/content/nav.json';

describe('TopNav', () => {
  it('uses live tokens, not green palette classes, for the follower return pill', () => {
    render(
      <BrowserRouter>
        <TopNav
          isFollowing
          showFollowerView={false}
          leaderName="Nico"
          onReturnToFollower={vi.fn()}
        />
      </BrowserRouter>,
    );

    const button = screen.getByRole('button', { name: 'Return' });
    expect(button.classList.contains('bg-live-tint')).toBe(true);
    expect(button.classList.contains('border-live-line')).toBe(true);
    expect(button.classList.contains('hover:border-live')).toBe(true);
    expect(button.classList.contains('hover:bg-live-line')).toBe(false);
    expect([...button.classList].some((cls) => cls.includes('green-'))).toBe(false);
  });

  // #554: touch tap targets below 768px — 44px minimum height, 8px gap.
  it('gives the Return pill a 44px minimum tap height', () => {
    render(
      <BrowserRouter>
        <TopNav
          isFollowing
          showFollowerView={false}
          leaderName="Nico"
          onReturnToFollower={vi.fn()}
        />
      </BrowserRouter>,
    );

    const button = screen.getByRole('button', { name: 'Return' });
    expect(button.classList.contains('min-h-[44px]')).toBe(true);
  });

  // #825: the pill became the shared ReturnToSessionButton; TopNav's copy
  // keeps its classes, title and name byte for byte.
  it('keeps the Return pill byte-identical: classes, title, name, and the tap', () => {
    const onReturn = vi.fn();
    render(
      <BrowserRouter>
        <TopNav isFollowing showFollowerView={false} leaderName="Nico" onReturnToFollower={onReturn} />
      </BrowserRouter>,
    );
    const button = screen.getByRole('button', { name: 'Return' });
    expect(button.className).toBe(
      'flex items-center gap-1.5 shrink-0 px-2 md:px-3 py-1.5 min-h-[44px] bg-live-tint border border-live-line hover:border-live rounded-full text-live transition-colors ml-1 mr-1 md:mr-2',
    );
    expect(button.getAttribute('title')).toBe("Return to Nico's session");
    fireEvent.click(button);
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('titles the Return pill "Return to session" with no leader name, and hides it while the follower view is up', () => {
    const { unmount } = render(
      <BrowserRouter>
        <TopNav isFollowing showFollowerView={false} onReturnToFollower={vi.fn()} />
      </BrowserRouter>,
    );
    expect(screen.getByRole('button', { name: 'Return' }).getAttribute('title')).toBe('Return to session');
    unmount();
    render(
      <BrowserRouter>
        <TopNav isFollowing showFollowerView leaderName="Nico" onReturnToFollower={vi.fn()} />
      </BrowserRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Return' })).toBeNull();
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
  it('hides the Band QR button below md while the Return pill is up', () => {
    const { container, unmount } = render(
      <BrowserRouter>
        <TopNav isFollowing showFollowerView={false} leaderName="Nico" onReturnToFollower={vi.fn()} onShowBandQR={vi.fn()} />
      </BrowserRouter>,
    );
    const both = within(container).getByRole('button', { name: 'Show band join QR' });
    expect(both.classList.contains('hidden')).toBe(true);
    expect(both.classList.contains('md:flex')).toBe(true);
    expect(within(container).getByRole('button', { name: 'Return' })).toBeTruthy();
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
