// #756 — the setlist page's title-row actions. At 390px the flat row of
// buttons pushed #root ~55px past the viewport, so below Tailwind `sm` the row
// folds into one ⋯ menu ("Setlist actions"). Which actions show and when each
// is disabled lives here, once, so the inline row and the menu cannot drift.

/** Tailwind's `sm` breakpoint: `sm:` styles apply from this width up. */
export const SETLIST_TITLE_INLINE_MIN_WIDTH = 640;

export type SetlistTitleActionsLayout = 'inline' | 'menu';

export function setlistTitleActionsLayout(viewportWidth: number): SetlistTitleActionsLayout {
  return viewportWidth < SETLIST_TITLE_INLINE_MIN_WIDTH ? 'menu' : 'inline';
}

export type SetlistTitleActionId = 'share' | 'transfer' | 'offline' | 'print' | 'export' | 'copyLink';

export interface SetlistTitleActionsInput {
  isOwner: boolean;
  /** The setlist is shared with a band, so it can be transferred. */
  hasSharedGroup: boolean;
  /** The offline cache is checking or caching. */
  offlineBusy: boolean;
  /** This visitor has no service worker, so a saved setlist cannot open
   *  offline (#359); Save offline is disabled and the notice says why. */
  offlineUnavailable: boolean;
  cacheableCount: number;
  itemCount: number;
  /** The live setlist (with its items) has loaded. */
  liveSetlistLoaded: boolean;
  holdsDriveCharts: boolean;
  publisherLoading: boolean;
  driveListed: boolean;
  /** An export is running (#1014): a second one cannot start. */
  exporting: boolean;
}

export interface SetlistTitleAction {
  id: SetlistTitleActionId;
  disabled: boolean;
}

/** The title row's actions in row order, owner-only ones only for the owner. */
export function setlistTitleActions(input: SetlistTitleActionsInput): SetlistTitleAction[] {
  const actions: SetlistTitleAction[] = [];
  if (input.isOwner) {
    actions.push({ id: 'share', disabled: false });
    if (input.hasSharedGroup) actions.push({ id: 'transfer', disabled: false });
  }
  actions.push({ id: 'offline', disabled: input.offlineBusy || input.offlineUnavailable || input.cacheableCount === 0 });
  actions.push({ id: 'print', disabled: input.itemCount === 0 });
  if (input.isOwner) {
    // A Drive-held setlist needs the claimed publisher for its chart ids; hold
    // Export until that read lands. Likewise hold it until the Drive list has
    // come back: a legacy title-only row that resolves to a Drive chart must
    // not export as plain JSON because the list had not come back yet. And one
    // export at a time (#1014).
    actions.push({
      id: 'export',
      disabled: input.exporting || !input.liveSetlistLoaded || input.itemCount === 0 || (input.holdsDriveCharts && input.publisherLoading) || !input.driveListed,
    });
  }
  actions.push({ id: 'copyLink', disabled: false });
  return actions;
}
