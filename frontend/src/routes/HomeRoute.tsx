import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { HomePage } from '@/components/HomePage';
import { BandsSheet } from '@/components/settings/BandsSheet';
import { useGroups } from '@/contexts/GroupsContext';
import { useSetlists } from '@/contexts/SetlistContext';
import { catalogInViewFrom, homeMountKey, homeTabFrom, withCatalogInView } from './homeAddressLogic';

export type HomeRouteProps = Omit<React.ComponentProps<typeof HomePage>, 'setlists' | 'bands' | 'onOpenBands' | 'openCatalogForVisit'>;

/**
 * Home route (#278) — the performance launcher. Setlists are pulled in here rather than in App so a Firestore
 * setlist snapshot re-renders this route alone, not the whole app tree.
 *
 * Bands on Home: the route owns the Bands sheet's open state, and mounts the same sheet Settings does, so a band
 * is one tap from Home.
 *
 * The catalog's address (#1019 Phase 4): `/browse` redirects here with `catalogInView` in router state. This route
 * reads it, passes `openCatalogForVisit` (narrow Home unfolds and scrolls to its Browse section) and keys
 * `HomePage` per arrival, so each arrival by the address mounts a fresh Home (`openCatalogForVisit` only seeds
 * state) and the Home tab, a plain `/`, mounts a plain one.
 */
export function HomeRoute(props: HomeRouteProps) {
  const { setlists } = useSetlists();
  const { groups } = useGroups();
  const [showBands, setShowBands] = useState(false);
  const location = useLocation();
  const catalogInView = catalogInViewFrom(location.state);
  // The nav's Home tab, tapped (also while already on Home, where nothing else would change): the page goes to
  // the top. Keyed on the location, so each tap counts; not on a rotation (no location change), not on a chart
  // closing back to `/` or on the catalog in view (neither carries the tab's state), so it cannot fight the
  // reveal or a restored place in the list. On a fresh mount from the catalog in view the folded or unfolded
  // section is the stored fold's, as for any plain Home.
  useEffect(() => {
    if (homeTabFrom(location.state)) document.getElementById('root')?.scrollTo({ top: 0 });
  }, [location.key, location.state]);
  return (
    <>
      <HomePage
        key={homeMountKey(catalogInView, location.key)}
        {...props}
        setlists={setlists}
        bands={groups}
        onOpenBands={() => setShowBands(true)}
        openCatalogForVisit={catalogInView}
      />
      {showBands && <BandsSheet onClose={() => setShowBands(false)} />}
    </>
  );
}

/**
 * `/browse`: lands on Home with the catalog in view. `replace`, so Back skips the address and goes to the page
 * before it; search and hash ride along, so an OAuth result or a bookmark's query survives; router state the
 * location carried survives too.
 */
export function CatalogAddressRedirect() {
  const location = useLocation();
  return (
    <Navigate
      replace
      to={{ pathname: '/', search: location.search, hash: location.hash }}
      state={withCatalogInView(location.state)}
    />
  );
}
