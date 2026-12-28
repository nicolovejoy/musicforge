// #68: the chart's address carries `?view=chords` while the chords view is up, so a reload keeps it and a
// link opens it. Wiring only; the rules are in utils/chordsViewAddressLogic.ts. Every write replaces the
// history entry, and a Groove Sync follower's address is neither read nor written.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { chordsAddressStep, type ChordsAddressShown } from '@/utils/chordsViewAddressLogic';

export function useChordsViewAddress(args: {
  shown: ChordsAddressShown;
  chartSlug: string | null;
  chartVersion: string | undefined;
  available: boolean;
  busy: boolean;
  following: boolean;
  openFromAddress: () => void;
}): void {
  const { shown, chartSlug, chartVersion, available, busy, following, openFromAddress } = args;
  const location = useLocation();
  const navigate = useNavigate();
  // The chart (slug and version) whose chords view was opened or shown already: the address opens it once at most
  // while that chart stays shown.
  const triedFor = useRef<string | null>(null);
  // Read through refs, so a new function identity from the owner, or a change of hash or state alone,
  // does not rerun the effect; a write still carries the latest hash and state.
  const openRef = useRef(openFromAddress);
  const carried = useRef({ hash: location.hash, state: location.state as unknown });
  useLayoutEffect(() => {
    openRef.current = openFromAddress;
    carried.current = { hash: location.hash, state: location.state };
  });

  useEffect(() => {
    const key = `${chartSlug}|${chartVersion ?? ''}`;
    // Another chart (or none) is shown: forget the last one, so Back or Forward onto its `view=chords` entry opens
    // the chords view again, as a reload of that address would. The open and the Sheet music switch keep the chart's
    // slug and version, so this never clears between "Sheet music" and the drop of `view` on the same chart.
    if (triedFor.current !== null && triedFor.current !== key) triedFor.current = null;
    if (shown === 'chords') triedFor.current = key;
    const step = chordsAddressStep({
      pathname: location.pathname,
      search: location.search,
      chartSlug,
      shown,
      following,
      available,
      busy,
      tried: triedFor.current === key,
    });
    if (step.kind === 'open') {
      triedFor.current = key;
      openRef.current();
    } else if (step.kind === 'write') {
      navigate(
        { pathname: location.pathname, search: step.search, hash: carried.current.hash },
        { replace: true, state: carried.current.state },
      );
    }
  }, [location.pathname, location.search, shown, chartSlug, chartVersion, available, busy, following, navigate]);
}
