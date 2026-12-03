// @vitest-environment happy-dom
//
// Public /about page. Like HowItWorksPage, no Firebase mocks: the page must
// stay Firebase-free so it can render before the auth guards in App.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { WhoMakesItPage } from './WhoMakesItPage';

afterEach(cleanup);

function renderPage(onOpenFeedback?: () => void, signedIn?: boolean) {
  render(
    <MemoryRouter>
      <WhoMakesItPage buildTime="2026-10-31" onOpenFeedback={onOpenFeedback} signedIn={signedIn} />
    </MemoryRouter>,
  );
}

describe('WhoMakesItPage', () => {
  it('has one h1 and the section headings', () => {
    renderPage();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Lead sheets by Eric, an app by Nico');
    const h2s = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(h2s).toEqual(['Who makes it', 'The project', 'Copyright and fair use']);
  });

  it('lists the bios in order, Nico then Eric', () => {
    renderPage();
    const h3s = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(h3s).toEqual(['Nico Lovejoy', 'Eric Benson']);
  });

  it('shows the photo with alt text and caption', () => {
    renderPage();
    expect(screen.getByAltText('Nico and Eric at SAM Camp').getAttribute('src')).toBe('/images/about-eric-and-nico.jpg');
    expect(screen.getByText('Nico (left) and Eric (right) at SAM Camp.')).toBeTruthy();
  });

  it('links to Piano House, the mailto, the chart, back and the other public pages', () => {
    renderPage(undefined, true);
    expect(screen.getByRole('link', { name: 'pianohouseproject.org' }).getAttribute('href')).toBe('https://www.pianohouseproject.org/');
    const mails = screen.getAllByRole('link', { name: 'nico@musicforge.org' });
    expect(mails).toHaveLength(2);
    for (const m of mails) expect(m.getAttribute('href')).toBe('mailto:nico@musicforge.org');
    expect(screen.getByRole('link', { name: 'Oh, Lady Be Good' }).getAttribute('href')).toBe('/song/oh-lady-be-good');
    expect(screen.getByRole('link', { name: /Back to the app/ }).getAttribute('href')).toBe('/');
    const nav = screen.getByRole('navigation', { name: 'MusicForge pages' });
    expect(within(nav).getByRole('link', { name: 'How it works' }).getAttribute('href')).toBe('/how-it-works');
    expect(within(nav).getByRole('link', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy');
    expect(within(nav).getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe('/terms');
    expect(within(nav).getByRole('link', { name: 'About' }).getAttribute('aria-current')).toBe('page');
  });

  it('reads "Sign in" for a signed-out visitor and "Back to the app" when signed in, both to "/"', () => {
    renderPage();
    expect(screen.getByRole('link', { name: /Sign in/ }).getAttribute('href')).toBe('/');
    expect(screen.queryByRole('link', { name: /Back to the app/ })).toBeNull();
    cleanup();
    renderPage(undefined, true);
    expect(screen.getByRole('link', { name: /Back to the app/ }).getAttribute('href')).toBe('/');
  });

  it('carries the fair-use paragraph and the build stamp', () => {
    renderPage();
    expect(screen.getByText(/Section 107 of US Copyright Law of 1976/)).toBeTruthy();
    expect(screen.getByText('MusicForge · Built 2026-10-31')).toBeTruthy();
    expect(screen.getByRole('main').contains(screen.getByRole('heading', { level: 1 }))).toBe(true);
  });

  it('opens feedback when signed in, and falls back to a mailto when not', () => {
    const open = vi.fn();
    renderPage(open);
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(open).toHaveBeenCalledTimes(1);
    cleanup();
    renderPage();
    expect(screen.getByRole('link', { name: 'Send feedback' }).getAttribute('href')).toBe('mailto:nico@musicforge.org');
  });
});
