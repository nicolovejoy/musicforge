// @vitest-environment happy-dom
//
// Shared shell for the public pages. Like the pages themselves it takes no
// Firebase: `signedIn` and `onOpenFeedback` arrive as props, so this file has
// no Firebase mocks and the shell's module graph must stay Firebase-free.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PublicPageShell, type PublicPageId } from './PublicPageShell';

afterEach(cleanup);

function renderShell(props: Partial<React.ComponentProps<typeof PublicPageShell>> = {}) {
  render(
    <MemoryRouter>
      <PublicPageShell current="about" buildTime="2026-11-13" {...props}>
        <h1>Page body</h1>
      </PublicPageShell>
    </MemoryRouter>,
  );
}

describe('PublicPageShell', () => {
  it('renders the four page links in a labelled nav', () => {
    renderShell();
    const nav = screen.getByRole('navigation', { name: 'MusicForge pages' });
    const links = Array.from(nav.querySelectorAll('a'));
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['About', '/about'],
      ['How it works', '/how-it-works'],
      ['Privacy', '/privacy'],
      ['Terms', '/terms'],
    ]);
  });

  it.each<[PublicPageId, string]>([
    ['about', 'About'],
    ['how-it-works', 'How it works'],
    ['privacy', 'Privacy'],
    ['terms', 'Terms'],
  ])('marks only %s as the current page', (current, label) => {
    renderShell({ current });
    const nav = screen.getByRole('navigation', { name: 'MusicForge pages' });
    const marked = Array.from(nav.querySelectorAll('a[aria-current="page"]'));
    expect(marked.map((a) => a.textContent)).toEqual([label]);
  });

  it('renders children inside main', () => {
    renderShell();
    const main = screen.getByRole('main');
    expect(main.contains(screen.getByRole('heading', { level: 1, name: 'Page body' }))).toBe(true);
  });

  it('makes Feedback a button that calls onOpenFeedback', () => {
    const open = vi.fn();
    renderShell({ onOpenFeedback: open });
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('falls back to a mailto link without onOpenFeedback', () => {
    renderShell();
    expect(screen.queryByRole('button', { name: 'Send feedback' })).toBeNull();
    const link = screen.getByRole('link', { name: 'Send feedback' });
    expect(link.getAttribute('href')?.startsWith('mailto:')).toBe(true);
  });

  it('shows the build stamp in the footer', () => {
    renderShell();
    expect(screen.getByText(/Built 2026-11-13/)).toBeTruthy();
  });

  it('switches the back label on signedIn, both to "/"', () => {
    renderShell({ signedIn: true });
    expect(screen.getByRole('link', { name: /Back to the app/ }).getAttribute('href')).toBe('/');
    expect(screen.queryByRole('link', { name: /Sign in/ })).toBeNull();
    cleanup();
    renderShell({ signedIn: false });
    expect(screen.getByRole('link', { name: /Sign in/ }).getAttribute('href')).toBe('/');
    expect(screen.queryByRole('link', { name: /Back to the app/ })).toBeNull();
  });

  it('shows no back link while the sign-in state is still loading, then the right one', () => {
    renderShell({ signedIn: false, authLoading: true });
    expect(screen.queryByRole('link', { name: /Sign in/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Back to the app/ })).toBeNull();
    // The page nav is unaffected.
    expect(screen.getByRole('link', { name: 'About' })).toBeTruthy();
    cleanup();
    renderShell({ signedIn: true, authLoading: false });
    expect(screen.getByRole('link', { name: /Back to the app/ })).toBeTruthy();
  });

  it('makes the standalone shell\'s MusicForge brand a link home', () => {
    renderShell();
    expect(screen.getByRole('link', { name: 'MusicForge' }).getAttribute('href')).toBe('/');
    // Also while the sign-in state is still loading.
    cleanup();
    renderShell({ authLoading: true });
    expect(screen.getByRole('link', { name: 'MusicForge' }).getAttribute('href')).toBe('/');
  });

  describe('embedded (inside the app, under its TopNav)', () => {
    it('has no brand, no back link and no <main> of its own', () => {
      renderShell({ embedded: true, signedIn: true });
      expect(screen.queryByRole('link', { name: 'MusicForge' })).toBeNull();
      expect(screen.queryByRole('link', { name: /Back to the app/ })).toBeNull();
      expect(screen.queryByRole('link', { name: /Sign in/ })).toBeNull();
      // The app's <main> is the only one; the shell must not nest a second.
      expect(screen.queryByRole('main')).toBeNull();
      expect(screen.getByRole('heading', { level: 1, name: 'Page body' })).toBeTruthy();
    });

    it('keeps the four page links, with the current one marked', () => {
      renderShell({ embedded: true, current: 'privacy' });
      const nav = screen.getByRole('navigation', { name: 'MusicForge pages' });
      expect(Array.from(nav.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual([
        '/about',
        '/how-it-works',
        '/privacy',
        '/terms',
      ]);
      expect(Array.from(nav.querySelectorAll('a[aria-current="page"]')).map((a) => a.textContent)).toEqual(['Privacy']);
    });

    it('keeps the footer: Send feedback and the build stamp', () => {
      const open = vi.fn();
      renderShell({ embedded: true, onOpenFeedback: open });
      fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
      expect(open).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Built 2026-11-13/)).toBeTruthy();
    });

    it('draws no ground of its own: the app owns the background and the height', () => {
      const { container } = render(
        <MemoryRouter>
          <PublicPageShell current="about" buildTime="2026-11-13" embedded>
            <h1>Page body</h1>
          </PublicPageShell>
        </MemoryRouter>,
      );
      expect(container.innerHTML).not.toContain('min-h-screen');
      expect(container.innerHTML).not.toContain('bg-ground');
    });

    it('widens the content column with wide', () => {
      renderShell({ embedded: true, wide: true });
      expect(screen.getByRole('heading', { level: 1 }).parentElement?.className).toContain('max-w-[1100px]');
    });
  });

  it('widens the content column with wide', () => {
    renderShell({ wide: true });
    expect(screen.getByRole('main').className).toContain('max-w-[1100px]');
    cleanup();
    renderShell();
    expect(screen.getByRole('main').className).toContain('max-w-[880px]');
  });
});
