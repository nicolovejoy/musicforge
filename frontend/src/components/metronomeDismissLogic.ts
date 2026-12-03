/**
 * #626 round 3 — the viewer metronome floats in a body portal at z90, above
 * everything the viewers render. Nico's ruling: one floating surface at a
 * time. These are the decisions behind that; the viewers and `Metronome.tsx`
 * only wire them up.
 */

/** A tap inside either of these never closes the floating metronome: the
 *  panel itself, and a viewer toolbar (it holds the metronome's own opener,
 *  so closing on pointerdown would reopen on click — a flicker). */
export const METRONOME_KEEP_OPEN_SELECTOR = '[data-metronome-panel], [data-viewer-toolbar]';

/** Whether a pointerdown on `target` should close the floating metronome. */
export function isMetronomeDismissTap(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  // #658: the viewer's Close button sits in the toolbar but is not exempt — the
  // first tap dismisses the panel (and swallowNextClick eats its click), a
  // second tap closes the chart.
  if (target.closest(VIEWER_CLOSE_SELECTOR)) return true;
  return !target.closest(METRONOME_KEEP_OPEN_SELECTOR);
}

/** The viewer's Close button; mark it so it can be carved out of the toolbar. */
export const VIEWER_CLOSE_SELECTOR = '[data-viewer-close]';

/** Every floating surface a viewer can open. Not every viewer has all of them. */
export type ViewerSurface =
  | 'metronome'
  | 'overflow-menu'
  | 'note-panel'
  | 'share-menu'
  | 'chart-options'
  | 'add-to-setlist'
  | 'feedback'
  | 'key-picker'
  | 'follower-list';

const ALL_SURFACES: readonly ViewerSurface[] = [
  'metronome', 'overflow-menu', 'note-panel', 'share-menu', 'chart-options',
  'add-to-setlist', 'feedback', 'key-picker', 'follower-list',
];

/** What has to close when `opened` opens: every other surface. One floating
 *  surface at a time, with no exceptions — a modal's backdrop does not
 *  reliably cover the openers of the others (Barstock's floating metronome
 *  control sits above its toolbar-nested modals; the z-70 viewer toolbar
 *  stays clickable above Chart Options' scrim, and in fullscreen above a
 *  portaled Add to Setlist), so the rule is enforced here, not by z-order. */
export function surfacesClosedByOpening(opened: ViewerSurface): ViewerSurface[] {
  return ALL_SURFACES.filter(s => s !== opened);
}

/** Where a body-level floating surface (metronome, setlist-note panel) is
 *  portaled. Fullscreen promotes the viewer into the browser top layer, so a
 *  <body> child would render behind it and never be seen (#627); while
 *  fullscreen is active the host is the fullscreen element instead. Callers
 *  read this at render and must re-render on `fullscreenchange`. */
export function floatingSurfaceHost(doc: Document): Element {
  return doc.fullscreenElement ?? doc.body;
}

export type ViewerSurfaceSetters = Partial<Record<ViewerSurface, (open: boolean) => void>>;

/** Open `surface`, first closing whatever it may not share the screen with.
 *  A surface the viewer does not have (no setter) is skipped. */
export function openViewerSurface(surface: ViewerSurface, setters: ViewerSurfaceSetters): void {
  for (const other of surfacesClosedByOpening(surface)) setters[other]?.(false);
  setters[surface]?.(true);
}

/** #841: what closes when the Groove Sync follower view comes up over a
 *  viewer (`covered` turns true): every surface, with no exceptions. Four of
 *  them leave the inert viewer root and float above the follower view (Add
 *  to Setlist and the note panel at z-85/z-80 on the floating host, the
 *  metronome at z-90); the rest sit inside the root, hidden and inert, but
 *  the modal ones still hold the dialog stack, so an Escape typed in the
 *  follower view would close a dialog nobody can see. And any of them still
 *  open would reappear, stale, when the user minimizes the follower view
 *  again. Closing is safe for the note panel (its editor flushes a pending
 *  write on unmount); the one draft it costs is unsent Send feedback text. */
export function surfacesClosedByCovering(): ViewerSurface[] {
  return [...ALL_SURFACES];
}

/** #841: whether this render is the one where the viewer became covered.
 *  A rising edge only: staying covered, or being uncovered, closes nothing,
 *  so a surface opened after the user minimizes the follower view stays up. */
export function coverClosesSurfaces(wasCovered: boolean, covered: boolean): boolean {
  return covered && !wasCovered;
}

/** Close every surface `surfacesClosedByCovering` names. A surface the viewer
 *  does not have (no setter) is skipped. */
export function closeViewerSurfacesOnCover(setters: ViewerSurfaceSetters): void {
  for (const surface of surfacesClosedByCovering()) setters[surface]?.(false);
}

/**
 * The tap that dismisses the metronome must not also act on the chart (a
 * Barstock chord-line tap would queue a tap-to-jump). `preventDefault` on the
 * pointerdown does not stop the click that follows it, so this eats that one
 * click, in the capture phase, before React sees it. It expires at the next
 * pointerdown or keydown, so a tap that never became a click (a scroll, a
 * cancelled pointer) cannot eat a later, unrelated click.
 */
export function swallowNextClick(doc: Document): void {
  const clear = () => {
    doc.removeEventListener('click', swallow, true);
    doc.removeEventListener('pointerdown', clear, true);
    doc.removeEventListener('keydown', clear, true);
  };
  function swallow(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    clear();
  }
  doc.addEventListener('click', swallow, true);
  doc.addEventListener('pointerdown', clear, true);
  doc.addEventListener('keydown', clear, true);
}
