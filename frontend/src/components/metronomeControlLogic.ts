import { MAX_BPM, MIN_BPM, clampBpm } from './metronomeReducer';
import { VIEWER_CHROME_BACKDROP } from '@/utils/viewerToolbarLogic';
import { pagedViewerFits } from './barstockPagedLogic';
import { splitViewportFits } from './viewerSplitLogic';
import { PAGE_INDICATOR_BAND_PX, PAGE_INDICATOR_CLEARANCE_PX } from '@/lib/songbookGeometry';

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

/** Whether a press on the readout was a tap: the tempo did not change during
 *  it, the pointer ended less than one drag step (`BPM_DRAG_PX_PER_STEP`)
 *  from where it went down, on both axes, and the press never became a hold
 *  (`readoutHoldBegins`). A tap opens the metronome panel; a drag only sets
 *  the tempo; a hold only raises the ruler. */
export function isReadoutTap(dx: number, dy: number, bpmChanged: boolean, held = false): boolean {
  return !held && !bpmChanged && Math.abs(dx) < BPM_DRAG_PX_PER_STEP && Math.abs(dy) < BPM_DRAG_PX_PER_STEP;
}

/** How long a press on the pill's tempo number must stay still before it is a
 *  hold and the scrub ruler rises. The owner's unconfirmed call 7 of
 *  docs/superpowers/specs/2026-12-27-metronome-redesign-design.md (confirmed
 *  2026-12-28); change it here alone. */
export const READOUT_HOLD_MS = 350;

/** Whether a press has become a hold: it has lasted `READOUT_HOLD_MS`, the
 *  tempo has not changed during it and the pointer is still within the tap
 *  slop (under one drag step on both axes). */
export function readoutHoldBegins(elapsedMs: number, dx: number, dy: number, bpmChanged: boolean): boolean {
  return (
    elapsedMs >= READOUT_HOLD_MS &&
    !bpmChanged &&
    Math.abs(dx) < BPM_DRAG_PX_PER_STEP &&
    Math.abs(dy) < BPM_DRAG_PX_PER_STEP
  );
}

/** Whether the scrub ruler is drawn during a press: once the press is a hold,
 *  or once a slide has changed the tempo (so a plain slide shows it too). */
export function readoutRulerShown({ held, bpmChanged }: { held: boolean; bpmChanged: boolean }): boolean {
  return held || bpmChanged;
}

/** The ruler's scale is the slide's, so its marks move under the centre mark
 *  by exactly the pointer's travel. */
export const RULER_PX_PER_BPM = BPM_DRAG_PX_PER_STEP;
/** How many BPM the ruler shows either side of the current tempo. */
export const RULER_HALF_SPAN_BPM = 30;
/** The ruler's scale in px: 240. */
export const RULER_WIDTH_PX = 2 * RULER_HALF_SPAN_BPM * RULER_PX_PER_BPM;

const RULER_TICK_EVERY_BPM = 2;
const RULER_LABEL_EVERY_BPM = 10;

export interface RulerMark {
  bpm: number;
  /** Px from the scale's left edge; the current tempo is at the centre. */
  x: number;
  /** A taller tick with a label: every 10 BPM. */
  major: boolean;
  label?: string;
}

/** The ruler's marks around `bpm`: a tick at every even BPM within
 *  `RULER_HALF_SPAN_BPM` of it, a major tick with its label at each 10, none
 *  outside the metronome's range. */
export function rulerMarks(bpm: number): RulerMark[] {
  const lo = bpm - RULER_HALF_SPAN_BPM;
  const hi = bpm + RULER_HALF_SPAN_BPM;
  const first = Math.ceil(Math.max(lo, MIN_BPM) / RULER_TICK_EVERY_BPM) * RULER_TICK_EVERY_BPM;
  const last = Math.min(hi, MAX_BPM);
  const marks: RulerMark[] = [];
  for (let tick = first; tick <= last; tick += RULER_TICK_EVERY_BPM) {
    const major = tick % RULER_LABEL_EVERY_BPM === 0;
    marks.push({ bpm: tick, x: (tick - lo) * RULER_PX_PER_BPM, major, ...(major ? { label: String(tick) } : {}) });
  }
  return marks;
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

/** The larger control on a big screen: 56px buttons (about 1.4 times 40px),
 *  32px in from the right and bottom edges. */
export const FLOATING_CONTROL_LARGE_HEIGHT_PX = 56;
export const FLOATING_CONTROL_LARGE_INSET_PX = 32;

export type FloatingControlSize = 'regular' | 'large';

/**
 * The control is larger exactly where panels dock (`splitViewportFits`):
 * landscape and at least 1000px wide. Everywhere else, the portrait iPad and
 * the phone layouts included, it is the size it always was.
 */
export function floatingControlSize(viewportW: number, viewportH: number): FloatingControlSize {
  return splitViewportFits(viewportW, viewportH) ? 'large' : 'regular';
}

/** The viewer a control floats in. BarStock's paged page reserves a band sized
 *  to the control's placement (`pagedBandPx`); the PDF page is fixed pixels. */
export type FloatingControlHost = 'pdf' | 'barstock';

/** The PDF viewer's large control sits at the regular bottom edge, not 32px up:
 *  an engraved page's footer line ends a little under the 32px mark on a
 *  1366x1024 window and the larger control covered its last characters. */
const FLOATING_CONTROL_PDF_LARGE_BOTTOM_PX = 16;

/** Where the control sits, in px from the viewport's right and bottom edges,
 *  and how tall it is: what the paged BarStock page's reserved band and the
 *  ground the control floats over are read from. `host` defaults to BarStock,
 *  whose band is sized for the 32px bottom. */
export function floatingControlPlacement(
  viewportW: number,
  viewportH: number,
  host: FloatingControlHost = 'barstock',
): { right: number; bottom: number; height: number } {
  if (floatingControlSize(viewportW, viewportH) === 'large') {
    return {
      right: FLOATING_CONTROL_LARGE_INSET_PX,
      bottom: host === 'pdf' ? FLOATING_CONTROL_PDF_LARGE_BOTTOM_PX : FLOATING_CONTROL_LARGE_INSET_PX,
      height: FLOATING_CONTROL_LARGE_HEIGHT_PX,
    };
  }
  return {
    right: floatingControlInset(viewportW, viewportH),
    bottom: FLOATING_CONTROL_BOTTOM_PX,
    height: FLOATING_CONTROL_HEIGHT_PX,
  };
}

/**
 * The band the paged BarStock page reserves at its foot, in screen px: the
 * page indicator's (`PAGE_INDICATOR_BAND_PX`, which is also the regular
 * control's top, 16 + 40), or on a large viewport the larger control's
 * (`bottom + height` plus the indicator's clearance), so the control floats
 * over no row and not over the footer.
 */
export function pagedBandPx(viewportW: number, viewportH: number): number {
  if (floatingControlSize(viewportW, viewportH) !== 'large') return PAGE_INDICATOR_BAND_PX;
  const { bottom, height } = floatingControlPlacement(viewportW, viewportH);
  return Math.max(PAGE_INDICATOR_BAND_PX, bottom + height + PAGE_INDICATOR_CLEARANCE_PX);
}

/**
 * Which ground the paged BarStock viewer's control floats over, from the
 * letterbox under the centred page (`letterboxBelowPage`): once the gap
 * reaches past the control's midline the control is mostly over the dark
 * ground and takes the light ink; otherwise it is over the sheet's reserved
 * band. In landscape the page fills the body (0px); a 768×1024 iPad leaves
 * 15px; an iPad Pro 11 in the installed app leaves 57px, an iPad mini 85px.
 * The midline is the placement's (`floatingControlPlacement`); without one,
 * the regular control's.
 */
export function pagedControlGround(
  letterboxPx: number,
  placement: { bottom: number; height: number } = {
    bottom: FLOATING_CONTROL_BOTTOM_PX,
    height: FLOATING_CONTROL_HEIGHT_PX,
  },
): 'sheet' | 'ground' {
  return letterboxPx >= placement.bottom + placement.height / 2 ? 'ground' : 'sheet';
}
