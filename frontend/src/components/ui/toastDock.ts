/**
 * Where a toast sits: centred above the bottom edge. `w-max` sizes the dock
 * to the toast's one-line width and the cap keeps 1rem clear on each side;
 * without them a `left-1/2` box only has the right half of the screen to lay
 * out in, and a long message wrapped into a narrow column (#730). The caller
 * adds its own z-index.
 */
export const TOAST_DOCK = 'fixed bottom-5 left-1/2 -translate-x-1/2 w-max max-w-[calc(100vw-2rem)]';
