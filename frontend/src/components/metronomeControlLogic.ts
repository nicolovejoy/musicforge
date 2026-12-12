import { clampBpm } from './metronomeReducer';
import { VIEWER_CHROME_BACKDROP } from '@/utils/viewerToolbarLogic';
import { pagedViewerFits } from './barstockPagedLogic';

/**
 * The metronome's floating control (#710): the pill that stays on the chart
 * while the metronome panel is closed. Pure pieces: the drag arithmetic, the
 * arrow-key step, the copy, and the pill's surface per host. The component is
 * `MetronomeFloatingControl` in Metronome.tsx.
 */

/** Reader-facing text for the control. Every button has an accessible name
 *  (ruling 4); the readout's names the tempo and says how to change it. */
export const METRONOME_CONTROL_COPY = {
  play: 'Play',
  pause: 'Pause',
  /** The caret that opens the metronome panel. */
  options: 'Metronome options',
  /** The X that ends the session (shown only while stopped). */
  end: 'End metronome',
  readout: (bpm: number) => `Tempo ${bpm} BPM, drag or use arrow keys to change`,
} as const;

/** Horizontal travel per BPM while dragging the readout (ruling 3). Under one
 *  step of travel a pointer-down is a tap, not a drag, and changes nothing. */
export const BPM_DRAG_PX_PER_STEP = 4;

/** The tempo a drag has reached: `dx` px of horizontal travel from the
 *  pointer-down point, right is faster, whole steps only, clamped to the
 *  metronome's range. Vertical travel is the caller's to ignore. */
export function bpmFromDrag(startBpm: number, dx: number): number {
  return clampBpm(startBpm + Math.trunc(dx / BPM_DRAG_PX_PER_STEP));
}

/** The BPM delta an arrow key on the focused readout asks for: ±1, ±10 with
 *  Shift; null for any other key (left to the viewer's own key router). */
export function bpmStepForKey(key: string, shift: boolean): number | null {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  const size = shift ? 10 : 1;
  return key === 'ArrowRight' ? size : -size;
}

/**
 * What the control floats over, which decides its wash and ink (ruling 2;
 * contrast is fixed in the foreground, docs/decisions.md 2026-09-18):
 *
 * - `sheet`: a white or near-white chart beneath — the PDF viewer's page, the
 *   paged BarStock viewer's page when it reaches the control's band (the
 *   band the page reserves at its foot, beside the page indicator pill) and
 *   the Groove Sync follower's chart. The floating chrome's black/25 wash
 *   (VIEWER_CHROME_BACKDROP; the toolbar pill no longer wears it) and the
 *   dark floating ink, 10:1 over white.
 * - `ground`: the paged BarStock viewer's dark ground (`bg-deep`), which is
 *   what lies under the control when a portrait letter page is shorter than
 *   the body and the letterbox under it reaches the control's band (most
 *   current iPads in the installed app). The same wash and the light
 *   floating ink, 19:1 there; the dark ink would be 1:1. `pagedControlGround`
 *   decides between this and `sheet` from the letterbox.
 * - `editor`: SongForge's page, which follows the app appearance (paper or
 *   studio). The same wash; the ink is the body's, so it is dark on paper and
 *   light in studio instead of one fixed tone that fails on the other ground.
 * - `dock`: the phone layout's dock under the page (#728), which has its own
 *   dark bar and ink. No wash, no ink of its own.
 *
 * No vertical padding on any of them: the pill is exactly as tall as its
 * 40px buttons (ruling 1), the key chip's size, so it stays inside the band
 * the paged viewer reserves under a page (PAGE_INDICATOR_BAND_PX).
 */
export type FloatingControlGround = 'sheet' | 'ground' | 'editor' | 'dock';

const PILL = 'flex items-center gap-1 rounded-full px-1';

export function floatingControlSurface(ground: FloatingControlGround): string {
  switch (ground) {
    case 'sheet':
      return `${PILL} viewer-floating-ink ${VIEWER_CHROME_BACKDROP}`;
    case 'ground':
      return `${PILL} viewer-floating-ink-light ${VIEWER_CHROME_BACKDROP}`;
    case 'editor':
      return `${PILL} ${VIEWER_CHROME_BACKDROP}`;
    case 'dock':
      return PILL;
  }
}

/** The control's band in the full-size paged viewer: `bottom-4` above the
 *  viewer body's bottom edge (the viewport's; the body reaches it), 40px tall. */
export const FLOATING_CONTROL_BOTTOM_PX = 16;
export const FLOATING_CONTROL_HEIGHT_PX = 40;

/** The control's right inset everywhere but a portrait iPad: `right-4`. */
export const FLOATING_CONTROL_RIGHT_PX = 16;
/** The extra clearance on a portrait iPad (#823): about half an inch, so the
 *  rightmost button (the options caret) is not flush with the screen edge. */
export const FLOATING_CONTROL_PORTRAIT_CLEARANCE_PX = 48;

/**
 * The control's right inset in both viewers (#823). On a portrait viewport
 * that fits the full-size page (short side at least PAGED_MIN_SHORT_SIDE, the
 * phone layout's threshold, #728) the caret moves in by half an inch: in the
 * installed iPad app it sat flush with the edge and missed taps. Landscape
 * keeps 16px, so the control stays inside the page's bottom margin with the
 * footer clear (#817); a phone-size viewport keeps 16px too (the paged
 * viewer's dock does not use this).
 */
export function floatingControlInset(viewportW: number, viewportH: number): number {
  const portraitTablet = viewportH > viewportW && pagedViewerFits(viewportW, viewportH);
  return portraitTablet ? FLOATING_CONTROL_RIGHT_PX + FLOATING_CONTROL_PORTRAIT_CLEARANCE_PX : FLOATING_CONTROL_RIGHT_PX;
}

/**
 * Which ground the paged BarStock viewer's control floats over, from the
 * letterbox under the centred page (`letterboxBelowPage`): once the gap
 * reaches past the control's midline the control is mostly over the dark
 * ground and takes the light ink; otherwise it is over the sheet's reserved
 * band. In landscape the page fills the body (0px); a 768×1024 iPad leaves
 * 15px; an iPad Pro 11 in the installed app leaves 57px, an iPad mini 85px.
 */
export function pagedControlGround(letterboxPx: number): 'sheet' | 'ground' {
  return letterboxPx >= FLOATING_CONTROL_BOTTOM_PX + FLOATING_CONTROL_HEIGHT_PX / 2 ? 'ground' : 'sheet';
}
