// @vitest-environment happy-dom
import { useEffect } from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { HomeRoute, CatalogAddressRedirect, type HomeRouteProps } from './HomeRoute';
import { HOME_TAB_STATE } from './homeAddressLogic';

const mounts = vi.hoisted(() => [] as boolean[]);

vi.mock('@/components/HomePage', () => ({
  HomePage: (props: { openCatalogForVisit?: boolean }) => {
    useEffect(() => {
      mounts.push(Boolean(props.openCatalogForVisit));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <p data-testid="home" />;
  },
}));
vi.mock('@/contexts/SetlistContext', () => ({ useSetlists: () => ({ setlists: [] }) }));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/components/settings/BandsSheet', () => ({ BandsSheet: () => null }));

let root: HTMLDivElement;
beforeEach(() => {
  mounts.length = 0;
  root = document.createElement('div');
  root.id = 'root';
  root.scrollTo = vi.fn() as never;
  document.body.append(root);
});
afterEach(() => {
  cleanup();
  root.remove();
});

function Probe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <span data-testid="where">{location.pathname + location.search + location.hash}</span>
      <span data-testid="state">{JSON.stringify(location.state)}</span>
      <button onClick={() => navigate('/browse')}>to-browse</button>
      <button onClick={() => navigate('/')}>to-home</button>
      <button onClick={() => navigate('/', { state: HOME_TAB_STATE })}>home-tab</button>
      <button onClick={() => navigate(-1)}>back</button>
    </div>
  );
}

function harness(entries: Array<string | { pathname: string; state?: unknown }>) {
  render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Routes>
        <Route path="/" element={<><HomeRoute {...({} as HomeRouteProps)} /><Probe /></>} />
        <Route path="/browse" element={<CatalogAddressRedirect />} />
        <Route path="/history" element={<Probe />} />
      </Routes>
    </MemoryRouter>,
  );
}
const where = () => screen.getByTestId('where').textContent;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('HomeRoute and the catalog address (#1019 Phase 4)', () => {
  it('/browse lands on / with its query and hash, and Home opens the catalog for the visit', () => {
    harness(['/browse?x=1#h']);
    expect(where()).toBe('/?x=1#h');
    expect(mounts).toEqual([true]);
  });

  it('a plain / does not', () => {
    harness(['/']);
    expect(mounts).toEqual([false]);
  });

  it('already on Home, each arrival by the address mounts a fresh Home; the Home tab mounts a plain one', () => {
    harness(['/']);
    click('to-browse');
    expect(mounts).toEqual([false, true]);
    click('to-browse');
    expect(mounts).toEqual([false, true, true]);
    click('to-home');
    expect(mounts).toEqual([false, true, true, false]);
  });

  it('Back from Home reached by the address goes to the page before it', () => {
    harness(['/history', '/browse']);
    expect(where()).toBe('/');
    click('back');
    expect(where()).toBe('/history');
  });

  it('state the location carried survives the address', () => {
    harness([{ pathname: '/browse', state: { from: 'x' } }]);
    expect(screen.getByTestId('state').textContent).toBe('{"from":"x","catalogInView":true}');
  });

  describe('the Home tab (#1019 Phase 4: tapping it while on Home must not look like nothing)', () => {
    const scrollTo = () => root.scrollTo as unknown as ReturnType<typeof vi.fn>;

    it('a tap on the tab scrolls the page to the top, every time, with no remount', () => {
      harness(['/']);
      click('home-tab');
      expect(scrollTo()).toHaveBeenCalledTimes(1);
      expect(scrollTo()).toHaveBeenLastCalledWith({ top: 0 });
      click('home-tab');
      expect(scrollTo()).toHaveBeenCalledTimes(2);
      expect(mounts).toEqual([false]);
    });

    it('the tab after the catalog in view mounts a plain Home and scrolls to the top', () => {
      harness(['/browse']);
      scrollTo().mockClear();
      click('home-tab');
      expect(mounts).toEqual([true, false]);
      expect(scrollTo()).toHaveBeenCalledWith({ top: 0 });
    });

    it('not on a plain arrival that is not the tab (a chart closing to /), nor on the catalog in view', () => {
      harness(['/']);
      click('to-home');
      expect(scrollTo()).not.toHaveBeenCalled();
      click('to-browse');
      expect(scrollTo()).not.toHaveBeenCalled();
    });
  });
});
