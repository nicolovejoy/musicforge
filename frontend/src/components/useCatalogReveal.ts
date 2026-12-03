import { useEffect, type RefObject } from 'react';
import { letterJumpPlan } from './catalogScrollLogic';
import { CATALOG_REVEAL_SETTLE_MS } from './homeCatalogFoldLogic';

/**
 * Narrow Home arrived by the catalog's address (#1019 Phase 4): while `active`, scroll `#root` so `section`
 * (the Browse section's top, its bar) sits at the fixed nav's bottom edge.
 *
 * One scroll at mount would land short or long: setlists and bands arrive from Firestore and recents from
 * history after mount, and the list mounts when the catalog loads, so content above (or inside) the section
 * changes height. So it places again on every resize of `section` or `launcher`, until the person's first
 * wheel, touchstart, pointerdown or keydown (the page never moves under someone who has started to use it)
 * or CATALOG_REVEAL_SETTLE_MS, whichever comes first. Placing is a no-op once stopped.
 *
 * The arithmetic is the A–Z jump's (`letterJumpPlan`): a target under something pinned over `#root`, here the
 * fixed nav. Instant, with no `behavior`.
 */
export function useCatalogReveal(
  active: boolean,
  section: RefObject<HTMLElement | null>,
  launcher: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!active) return;
    const root = document.getElementById('root');
    const target = section.current;
    if (!root || !target) return;

    let stopped = false;
    const place = () => {
      if (stopped) return;
      const plan = letterJumpPlan({
        root: 'element',
        rowTop: target.getBoundingClientRect().top,
        rootTop: root.getBoundingClientRect().top,
        rootScrollTop: root.scrollTop,
        pinnedOffset: document.querySelector('[data-app-nav]')?.getBoundingClientRect().bottom ?? 0,
      });
      if (plan.kind === 'scrollRoot') root.scrollTo({ top: plan.top });
    };

    place();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(place);
      observer.observe(target);
      if (launcher.current) observer.observe(launcher.current);
    }

    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const stop = () => {
      stopped = true;
      observer?.disconnect();
      window.clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, stop, { capture: true });
    };
    const timer = window.setTimeout(stop, CATALOG_REVEAL_SETTLE_MS);
    for (const e of events) window.addEventListener(e, stop, { capture: true, passive: true });

    return stop;
  }, [active, section, launcher]);
}
