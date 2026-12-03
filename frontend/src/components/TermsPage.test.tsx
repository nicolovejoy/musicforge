// @vitest-environment happy-dom
//
// The one Terms and privacy page (`/terms` and `/privacy`; #511, and Nico's
// 2026-11-16 ruling: one page, terms then privacy, kept short). Pins the
// facts that matter for an honest agreement: an edit that drifts from what
// the app does should fail a test here.

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TermsPage, ContactLine } from './TermsPage';
import content from '@/content/terms.json';

afterEach(cleanup);

function renderPage(props: { signedIn?: boolean; part?: 'terms' | 'privacy'; onOpenFeedback?: () => void } = {}) {
  return render(
    <MemoryRouter>
      <TermsPage {...props} buildTime="2026-11-13" />
    </MemoryRouter>
  );
}

const allText = (sections: { paragraphs?: string[]; bullets?: string[] }[]) =>
  sections.flatMap(s => [...(s.paragraphs ?? []), ...(s.bullets ?? [])]).join(' ');

describe('TermsPage', () => {
  it('is one page: a Terms part, then a Privacy part', () => {
    const { getByRole, getAllByRole } = renderPage();
    expect(getByRole('heading', { level: 1, name: 'Terms and privacy' })).toBeTruthy();
    expect(getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Terms', 'Privacy']);
    expect(getByRole('heading', { level: 2, name: 'Privacy' }).id).toBe('privacy');
  });

  it('states the Last updated date', () => {
    const { getByText } = renderPage();
    getByText(/Last updated 2026-11-16/);
  });

  it('says using MusicForge means agreeing to the terms and the privacy notes', () => {
    const { getByText } = renderPage();
    getByText(/By using MusicForge you agree to these terms and to the privacy notes below them/);
    getByText(/they will change as we learn/);
  });

  it('stays short (Nico, 2026-11-16): both parts together are under 60% of the old Terms page alone (769 words)', () => {
    const words = allText([...content.sections, ...content.privacySections]).split(/\s+/).length;
    expect(words).toBeLessThan(460);
  });

  it('says anybody can publish and a chart can be kept unshared', () => {
    const { getByText } = renderPage();
    getByText(/Anybody can publish charts to the MusicForge community/);
    getByText(/your own charts that you do not share/);
  });

  it("describes Eric's charts: read-only, printing allowed, no commercial use or sharing, and no promise of a public-domain-only catalog", () => {
    const { getByText, container } = renderPage();
    getByText(/read-only in the app/);
    getByText(/may be saved on your device/);
    getByText(/Play them and print them, for yourself and your band/);
    getByText(/No commercial use or commercial sharing of any kind/);
    expect(getByText('github.com/neonscribe/lilypond-lead-sheets').getAttribute('href')).toBe('https://github.com/neonscribe/lilypond-lead-sheets');
    expect(container.textContent).not.toMatch(/public domain/i);
  });

  it('says it is free for now, and makes no claim about where charts render', () => {
    const { getByText, container } = renderPage();
    getByText(/free for now/);
    expect(container.textContent).not.toMatch(/compiles on our servers/);
  });

  it('explains deletion goes through Send feedback and is done by hand', () => {
    const { getByText } = renderPage();
    getByText(/To delete your account, use the Send feedback button/);
  });

  it('says what the account holds, and that nothing is sold', () => {
    const { getByText } = renderPage();
    getByText(/account's ID, email address and name/);
    getByText(/We sell nothing and show no ads/);
  });

  it('states Drive access is limited to files the app made or opened, and that Disconnect revokes and deletes the credential', () => {
    // drive-server-oauth.md: the encrypted refresh token is held server-side
    // (driveOAuthCredentials/{uid}); Disconnect revokes at Google and deletes it.
    const { getByText } = renderPage();
    getByText(/in one MusicForge folder/);
    getByText(/only see files it created or you opened with it, never your whole Drive/);
    getByText(/Disconnect in Settings revokes it at Google and deletes it from our server/);
  });

  it("carries Google's Limited Use disclosure with a link to the policy", () => {
    const { getByText, getByRole } = renderPage();
    getByText(/will adhere to the Google API Services User Data Policy, including the Limited Use requirements/);
    expect(getByRole('link', { name: 'Google API Services User Data Policy' }).getAttribute('href'))
      .toBe('https://developers.google.com/terms/api-services-user-data-policy');
  });

  it('names the usage events and says they are tied to the sign-in (#507)', () => {
    // Identity comes from the verified bearer token and a per-device anonId (usageBeacon.ts).
    const { getByText } = renderPage();
    getByText(/App opens, song opens, load timing and errors/);
    getByText(/isn't anonymous/);
    getByText(/including which songs you open/);
    getByText(/We don't see what is in a chart you bring and don't publish/);
  });

  it('says email is opt-in', () => {
    const { getByText } = renderPage();
    getByText(/Only if you tick the box/);
  });

  it('describes sharing: read-only setlists, the Groove Sync share, nothing public unless published', () => {
    const { getByText } = renderPage();
    getByText(/A setlist you share is read-only for others/);
    getByText(/the leader shares the current song, its settings and the page/);
    getByText(/Nothing of yours is public unless you publish it/);
  });

  it('lists the outside services, Google Analytics among them, and claims neither PostHog nor Sentry', () => {
    // firebase.ts sends events through firebase/analytics; main.tsx mounts
    // @vercel/analytics; neither posthog nor sentry is in the code (#510).
    const { getByText, container } = renderPage();
    getByText(/Firebase: sign-in, our database, and Google Analytics events/);
    getByText(/Vercel: hosts this site and counts page views/);
    getByText(/Fly\.io: hosts our server/);
    getByText(/Resend: sends the product updates email if you asked for it/);
    expect(container.textContent).not.toMatch(/posthog|sentry|crashlytics|iOS/i);
  });

  it('renders every section title from the content file inside <main>', () => {
    const { getByRole } = renderPage();
    const main = within(getByRole('main'));
    for (const section of [...content.sections, ...content.privacySections]) {
      expect(main.getByRole('heading', { level: 3, name: section.title })).toBeTruthy();
    }
  });

  it('marks Terms current at /terms and Privacy current at /privacy, on the same page', () => {
    const terms = renderPage();
    const nav = terms.getByRole('navigation', { name: 'MusicForge pages' });
    expect(within(nav).getByRole('link', { name: 'Terms' }).getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByRole('link', { name: 'Privacy' }).getAttribute('aria-current')).toBeNull();
    cleanup();
    const privacy = renderPage({ part: 'privacy' });
    const nav2 = privacy.getByRole('navigation', { name: 'MusicForge pages' });
    expect(within(nav2).getByRole('link', { name: 'Privacy' }).getAttribute('aria-current')).toBe('page');
    expect(privacy.getByRole('main').querySelector('h1')?.textContent).toBe('Terms and privacy');
    privacy.getByRole('contentinfo');
  });

  it('carries the build stamp in the shell footer', () => {
    const { getByText } = renderPage();
    getByText(/Built 2026-11-13/);
  });

  it('reads Sign in for a signed-out visitor and Back to the app when signed in', () => {
    const out = renderPage({ signedIn: false });
    expect(out.getByRole('link', { name: /Sign in/ }).getAttribute('href')).toBe('/');
    cleanup();
    const inn = renderPage({ signedIn: true });
    expect(inn.getByRole('link', { name: /Back to the app/ }).getAttribute('href')).toBe('/');
  });

  it('offers a feedback button only when onOpenFeedback is passed', () => {
    const without = renderPage();
    expect(without.queryByRole('button', { name: 'Send feedback' })).toBeNull();
    cleanup();
    const withIt = renderPage({ signedIn: true, onOpenFeedback: () => {} });
    expect(withIt.getByRole('button', { name: 'Send feedback' })).toBeTruthy();
  });

  it('carries no camp references (#507)', () => {
    const { container } = renderPage();
    expect(container.textContent).not.toMatch(/camp/i);
  });
});

describe('ContactLine', () => {
  it('falls back to Send feedback when no contact address is configured', () => {
    const { getByText } = render(<ContactLine email="" />);
    getByText(/Use the Send feedback button once signed in/);
  });

  it('shows a mailto link when a contact address is configured', () => {
    const { getByRole } = render(<ContactLine email="nico@musicforge.org" />);
    expect(getByRole('link', { name: 'nico@musicforge.org' }).getAttribute('href')).toBe('mailto:nico@musicforge.org');
  });
});
