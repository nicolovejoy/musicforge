/**
 * useCloseSurfacesOnCover (#841) — when the Groove Sync follower view comes
 * up over a chart viewer (`covered` turns true), close every menu, panel and
 * modal the viewer has open. #830 made the viewer root inert while covered,
 * but the surfaces portaled to the floating host (Add to Setlist, the note
 * panel, the metronome) sit outside that root and above the follower view.
 * The decisions are in metronomeDismissLogic.ts (`coverClosesSurfaces`,
 * `surfacesClosedByCovering`); this only wires them to the viewer's state.
 *
 * The close happens during render (the "adjust state on a prop change"
 * pattern), not in an effect, so the surfaces unmount in the same commit
 * that makes the root inert. Their focus-return cleanups (useDialogChrome,
 * useMenuKeyboard) then run before the viewer's own blur effect for
 * `covered`, which drops whatever focus they handed back into the root.
 */
import { useState } from 'react';
import {
  closeViewerSurfacesOnCover,
  coverClosesSurfaces,
  type ViewerSurfaceSetters,
} from '@/components/metronomeDismissLogic';

export function useCloseSurfacesOnCover(covered: boolean | undefined, setters: ViewerSurfaceSetters): void {
  const isCovered = !!covered;
  const [wasCovered, setWasCovered] = useState(isCovered);
  if (wasCovered !== isCovered) {
    setWasCovered(isCovered);
    if (coverClosesSurfaces(wasCovered, isCovered)) closeViewerSurfacesOnCover(setters);
  }
}
