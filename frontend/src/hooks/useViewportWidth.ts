import { useSyncExternalStore } from 'react';

/** Subscribe to window resizes (rotation included). */
function subscribe(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  window.addEventListener('orientationchange', onChange);
  return () => {
    window.removeEventListener('resize', onChange);
    window.removeEventListener('orientationchange', onChange);
  };
}

const read = () => window.innerWidth;

/**
 * `window.innerWidth`, re-read on resize and rotation. The chart viewers are
 * `fixed inset-0`, so the window width IS the width their toolbars have
 * (#340: which controls sit inline is decided from it in viewerToolbarLogic).
 */
export function useViewportWidth(): number {
  return useSyncExternalStore(subscribe, read, read);
}

const readHeight = () => window.innerHeight;

/** `window.innerHeight`, re-read on resize and rotation (same subscription as
 *  `useViewportWidth`). The paged BarStock viewer needs both to decide whether
 *  the screen is big enough for a page. */
export function useViewportHeight(): number {
  return useSyncExternalStore(subscribe, readHeight, readHeight);
}

const readRootFontPx = () => {
  const px = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(px) && px > 0 ? px : 16;
};

/**
 * The root font size in px — what 1rem is right now. The viewer toolbars'
 * controls are sized in rem, so a larger browser font (Chrome "Large" is a
 * 20px root) makes every button wider at the same window width (#340 fix
 * round 1). Re-read on resize/rotation; a font-size change in browser
 * settings normally reloads or resizes the page, and the next render reads
 * it either way.
 */
export function useRootFontPx(): number {
  return useSyncExternalStore(subscribe, readRootFontPx, () => 16);
}
