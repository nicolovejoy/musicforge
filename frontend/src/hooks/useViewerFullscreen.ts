import { useCallback, useEffect, useState, type RefObject } from 'react';

/**
 * Element fullscreen for a chart viewer (the PDF viewer and the BarStock
 * viewer). The element in `ref` is the one that goes fullscreen: the viewer's
 * root. The browser pins a fullscreen element to the screen edges, so a docked
 * panel's inset lives on an inner chart region, never on that root.
 *
 * `isFullscreen` follows `fullscreenchange`, including a fullscreen the browser
 * leaves on its own, so a viewer that portals to `floatingSurfaceHost`
 * re-renders as the host changes. The decisions are elsewhere: `f` toggles and
 * Escape leaves fullscreen before it closes the chart (`keyboardAction`); the
 * ⋯ row shows only where `document.fullscreenEnabled` is true (ViewerToolbar).
 */
export function useViewerFullscreen(ref: RefObject<HTMLElement | null>) {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const handleFullscreenChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggle = useCallback(async () => {
    try {
      if (!isFullscreen) {
        await ref.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.error('Fullscreen error:', err);
    }
  }, [isFullscreen, ref]);

  const exit = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.error('Exit fullscreen error:', err);
    }
  }, []);

  return { isFullscreen, toggle, exit };
}
