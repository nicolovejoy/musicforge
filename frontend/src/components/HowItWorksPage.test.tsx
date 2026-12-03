// @vitest-environment happy-dom
//
// Value-story page (`/how-it-works`). Pins: the thesis headline, the Groove
// Sync claim (the page's whole reason to exist), the transposition payoff,
// the get-started link, and the funnel event with its stable name (mocked
// sink — the name is what GA4 queries key on).
//
// Deliberately no Firebase mocks: the page touches no Firestore/API path, so
// its module graph must stay Firebase-free. If this file starts failing to
// load with auth/invalid-api-key on CI, the page gained a Firebase-touching
// import and that is the regression.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { HowItWorksPage } from './HowItWorksPage';
import { setTelemetrySink } from '@/services/telemetry';
import { MAC_DATA_ACCESS_COPY } from './macDataAccessNoticeLogic';
import features from '@/content/features.json';

type Call = [string, Record<string, string | number>];

function captureSink(): Call[] {
  const calls: Call[] = [];
  setTelemetrySink((event, params) => {
    calls.push([event, params]);
  });
  return calls;
}

afterEach(() => {
  setTelemetrySink(null);
  cleanup();
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderPage(props: { signedIn?: boolean; embedded?: boolean; onOpenFeedback?: () => void } = {}) {
  return render(
    <MemoryRouter initialEntries={['/how-it-works']}>
      <Routes>
        <Route
          path="/how-it-works"
          element={
            <HowItWorksPage
              signedIn={props.signedIn}
              embedded={props.embedded}
              buildTime="2026-11-13T00:00:00Z"
              onOpenFeedback={props.onOpenFeedback}
            />
          }
        />
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('the story', () => {
  it('leads with the thesis headline', () => {
    const { getByRole } = renderPage();
    expect(
      getByRole('heading', {
        name: 'The right chart, in your key, the moment the leader picks a song.',
      })
    ).toBeTruthy();
  });

  it('tells all three beats — songbook, band, Groove Sync', () => {
    const { getByRole } = renderPage();
    expect(getByRole('heading', { name: 'The songbook' })).toBeTruthy();
    expect(getByRole('heading', { name: 'The band' })).toBeTruthy();
    expect(getByRole('heading', { level: 2, name: 'Groove Sync' })).toBeTruthy();
  });

  it('makes the Groove Sync claim: Share with band, transposed for every player', () => {
    const { getByText } = renderPage();
    getByText(/taps Share with band/);
    getByText(/Every device following along/);
    getByText(/transposed for its own player/);
    // The payoff — the sentence the email audience should walk away with.
    getByText(/Nobody flips pages, nobody calls\s+keys/);
  });

  it('describes the band card with the read-only setlist model', () => {
    const { getByText } = renderPage();
    getByText(/everyone can open it; only its owner edits it, and anyone can copy it/);
  });

  it('carries no screenshots — the page is text and diagram only', () => {
    const { queryByAltText, container } = renderPage();
    expect(queryByAltText('All of Me — engraved lead sheet')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('the Groove Sync diagram', () => {
  it('labels the leader button with the real control, Share with band, in both variants', () => {
    const { getAllByText, queryByText } = renderPage();
    expect(getAllByText('Share with band')).toHaveLength(2);
    expect(queryByText('Share Charts')).toBeNull();
  });


  it('is an accessible image at both widths: leader fanning out to Alto E♭, Tenor B♭, Piano C', () => {
    const { getAllByRole, getAllByText } = renderPage();
    // Two variants share one aria-label: the wide fan (sm and up) and the
    // stacked narrow one whose type stays legible at phone widths — CSS
    // shows exactly one at a time (hidden sm:block / sm:hidden).
    const diagrams = getAllByRole('img', {
      name: /leader.*Alto sees E flat.*Tenor sees B flat/i,
    });
    expect(diagrams).toHaveLength(2);
    for (const diagram of diagrams) {
      expect(diagram.tagName.toLowerCase()).toBe('svg');
    }
    // The three follower labels — the "everyone in their own key" picture —
    // drawn in each variant.
    expect(getAllByText('Alto — E♭')).toHaveLength(2);
    expect(getAllByText('Tenor — B♭')).toHaveLength(2);
    expect(getAllByText('Piano — C')).toHaveLength(2);
  });
});

describe('installing on a Mac (#537)', () => {
  it('carries the macOS Data Access note from the shared copy constant, after the story and before the footer', () => {
    const { getByRole, getByText } = renderPage();
    const heading = getByRole('heading', { name: MAC_DATA_ACCESS_COPY.howItWorksHeading });
    expect(heading.textContent).toBe('Installing on a Mac');
    const section = heading.closest('section');
    expect(section?.textContent).toContain(MAC_DATA_ACCESS_COPY.howItWorksLead);
    expect(section?.textContent).toContain(MAC_DATA_ACCESS_COPY.body);
    expect(section?.textContent).toContain('Files & Folders');
    expect(section?.textContent).toContain('MusicForge works either way');
    // The Groove Sync story comes before it, the features section after it,
    // and the get-started section is last.
    const grooveSync = getByRole('heading', { level: 2, name: 'Groove Sync' });
    const cta = getByText(/A free account is all it takes/).closest('section');
    expect(grooveSync.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(cta!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('get started link', () => {
  it('navigates to /', () => {
    const { getByRole } = renderPage();
    const link = getByRole('link', { name: /Get started/ });
    expect(link.getAttribute('href')).toBe('/');
    fireEvent.click(link);
    // MemoryRouter has no / route registered here — the probe catches it.
    expect(document.querySelector('[data-testid="location"]')?.textContent).toBe('/');
  });

  it('tunes the closing line to the visitor: signed-out gets the free-account nudge', () => {
    const { getByText } = renderPage();
    getByText(/A free account is all it takes/);
  });

  it('tunes the closing line to the visitor: signed-in gets the returning-user nudge', () => {
    const { getByText, queryByText } = renderPage({ signedIn: true });
    getByText(/You already have an account/);
    expect(queryByText(/A free account is all it takes/)).toBeNull();
  });

  it('drops the whole section when drawn inside the app: a reader already in MusicForge has nothing to open', () => {
    const { queryByText, queryByRole, getByRole } = renderPage({ signedIn: true, embedded: true });
    expect(queryByText(/open MusicForge/)).toBeNull();
    expect(queryByText(/You already have an account/)).toBeNull();
    expect(queryByText(/A free account is all it takes/)).toBeNull();
    expect(queryByRole('link', { name: /Get started/ })).toBeNull();
    // The rest of the page is unchanged: the Mac note is still there.
    getByRole('heading', { name: MAC_DATA_ACCESS_COPY.howItWorksHeading });
  });
});

describe('the public shell', () => {
  it('marks How it works as the current page in the nav', () => {
    const { getByRole } = renderPage();
    const nav = getByRole('navigation', { name: 'MusicForge pages' });
    const marked = Array.from(nav.querySelectorAll('a[aria-current="page"]'));
    expect(marked.map((a) => a.textContent)).toEqual(['How it works']);
  });

  it('has one Privacy link and one Terms link, both in the shell nav (#474, #511)', () => {
    const { getAllByRole, getByRole } = renderPage();
    const nav = getByRole('navigation', { name: 'MusicForge pages' });
    const privacy = getAllByRole('link', { name: 'Privacy' });
    const terms = getAllByRole('link', { name: 'Terms' });
    expect(privacy).toHaveLength(1);
    expect(terms).toHaveLength(1);
    expect(nav.contains(privacy[0])).toBe(true);
    expect(nav.contains(terms[0])).toBe(true);
    expect(privacy[0].getAttribute('href')).toBe('/privacy');
    expect(terms[0].getAttribute('href')).toBe('/terms');
  });

  it('puts the get-started call to action inside main, not in a page footer', () => {
    const { getByText, getByRole } = renderPage();
    const cta = getByText(/A free account is all it takes/).closest('section');
    expect(cta).not.toBeNull();
    expect(getByRole('main').contains(cta)).toBe(true);
    expect(cta!.closest('footer')).toBeNull();
    expect(cta!.querySelector('a[href="/"]')?.textContent).toMatch(/Get started/);
  });

  it('shows the build stamp and the feedback button from the shell footer', () => {
    const open = vi.fn();
    const { getByText, getByRole } = renderPage({ onOpenFeedback: open });
    getByText(/2026-11-13T00:00:00Z/);
    fireEvent.click(getByRole('button', { name: 'Send feedback' }));
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('the feature tour (#features)', () => {
  it('is a section headed "What you can do" after the Groove Sync story and before the Mac note', () => {
    const { container, getByRole } = renderPage();
    const section = container.querySelector('#features');
    expect(section).not.toBeNull();
    const heading = getByRole('heading', { level: 2, name: 'What you can do' });
    expect(section!.contains(heading)).toBe(true);
    const grooveSync = getByRole('heading', { level: 2, name: 'Groove Sync' });
    const mac = getByRole('heading', { name: MAC_DATA_ACCESS_COPY.howItWorksHeading });
    expect(grooveSync.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(mac) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lists every title and text from features.json', () => {
    const { container } = renderPage();
    const section = container.querySelector('#features')!;
    const titles = Array.from(section.querySelectorAll('h3')).map((h) => h.textContent);
    expect(titles).toEqual(features.items.map((item) => item.title));
    for (const item of features.items) {
      expect(section.textContent).toContain(item.text);
    }
  });

  it('keeps the retired iPad app out of the page', () => {
    const { container } = renderPage();
    expect(container.textContent).not.toMatch(/iPad App|TestFlight/);
  });
});

describe('funnel event', () => {
  it('fires how_it_works_view once on mount', () => {
    const calls = captureSink();
    renderPage();
    expect(calls.filter(([name]) => name === 'how_it_works_view')).toHaveLength(1);
  });

  // A signed-in direct load draws the page in the light shell, then in the app
  // once the profile lands: the page unmounts and a new one mounts in the same
  // commit. That is one view, not two.
  it('counts one view when the page remounts in the same commit (the light shell to app frame switch)', async () => {
    const calls = captureSink();
    function FrameSwitch({ app }: { app: boolean }) {
      const page = <HowItWorksPage buildTime="x" embedded={app} signedIn />;
      return app ? <div data-frame="app">{page}</div> : <section data-frame="light">{page}</section>;
    }
    const tree = (app: boolean) => (
      <MemoryRouter initialEntries={['/how-it-works']}>
        <FrameSwitch app={app} />
      </MemoryRouter>
    );
    const { rerender, unmount } = render(tree(false));
    rerender(tree(true));
    expect(document.querySelector('[data-frame="app"]')).not.toBeNull();
    expect(calls.filter(([name]) => name === 'how_it_works_view')).toHaveLength(1);
    unmount();
  });

  it('counts a later visit again, after the reader left the page and came back', async () => {
    const calls = captureSink();
    const first = renderPage();
    first.unmount();
    // Leaving the page and coming back is never the same commit.
    await Promise.resolve();
    const second = renderPage();
    second.unmount();
    expect(calls.filter(([name]) => name === 'how_it_works_view')).toHaveLength(2);
  });

  it('renders fine with no sink wired (analytics blocked/unavailable)', () => {
    setTelemetrySink(null);
    expect(() => renderPage()).not.toThrow();
  });
});
