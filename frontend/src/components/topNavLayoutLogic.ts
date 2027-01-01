import { isPublicPagePath } from '@/utils/publicPageFrameLogic';
import { CATALOG_ADDRESS } from '@/utils/catalogAddress';

/** #554: tap-target sizing shared by every TopNav control. Below `md`
 *  (768px) each control needs at least a 44px hit height. The plan asked for
 *  an 8px gap between neighbours too, but at 390px that pushed the row past
 *  the nav with the Band QR button (292px of content in 265) or the Return
 *  pill (244 in 225), measured in e2e/nav-phone-width.spec.ts. The
 *  no-horizontal-scroll rule wins (final review I3), so the gap is 4px at
 *  every width, up from the old `gap-0.5` (2px) at the narrow end. 34px-wide
 *  targets already meet WCAG 2.5.8 spacing. The Band QR button also drops its
 *  sub-md `ml-1` for the same reason. That left 1px of headroom, and iPhone
 *  SE is 375px wide, so tabs also drop to `px-1.5` below md (30px wide,
 *  44px tall): at 375 the row is 240/250 with Band QR and 200/210 with
 *  Return (controller ruling, 2026-09-24). Those widths were measured with six
 *  tabs; #1019 dropped Browse, so five tabs fit with room to spare. */
export const NAV_MIN_TAP_HEIGHT_CLASS = 'min-h-[44px]';
export const NAV_GAP_CLASS = 'gap-1';

/** Where page content starts under the fixed TopNav: the old 5rem (the 3.5rem
 *  bar, its border and a gap) plus the safe-area inset the bar itself adds
 *  (`pt-[env(safe-area-inset-top)]`). Without the inset, on a phone with a
 *  notch (the installed app, where the page runs under the status bar) the
 *  bar grew by the inset and covered the top of every page: the first line of
 *  Settings, the Setlists buttons, the History heading. */
export const MAIN_TOP_PAD_CLASS = 'pt-[calc(5rem+env(safe-area-inset-top))]';

/** Where page content starts on a route that shows no TopNav (the open
 *  SongForge editor): the old `pt-4` plus the safe-area inset. With the bare
 *  `pt-4` on a phone with a notch the editor's top row, Back among it, sat
 *  under the status bar and could not be tapped. */
export const MAIN_TOP_PAD_NO_NAV_CLASS = 'pt-[calc(1rem+env(safe-area-inset-top))]';

/** The menu bar's own size, from one source: `--app-nav-row` (the row of
 *  tabs) and `--app-nav-rule` (the line under it) in src/index.css. The bar is
 *  one height at every width, so a CSS variable is enough and nothing is
 *  measured. TopNav draws itself with the first two classes; anything that
 *  pins under the bar takes its edge from the same variables. */
export const NAV_ROW_HEIGHT_CLASS = 'h-[var(--app-nav-row)]';
export const NAV_RULE_CLASS = 'border-b-[length:var(--app-nav-rule)]';

/** The menu bar's bottom edge as a CSS length: the row, the rule and the
 *  safe-area inset the bar adds above the row. */
export const NAV_BOTTOM_CSS = 'calc(var(--app-nav-row) + var(--app-nav-rule) + env(safe-area-inset-top))';

/** `top` for a bar that pins under the menu bar (the open setlist's filter
 *  bar): exactly the menu bar's bottom edge, NAV_BOTTOM_CSS as a class. It
 *  was the 5rem where <main> starts, 23px below the bar, and a setlist row
 *  showed through the gap once the list scrolled (public issue 200). */
export const STICKY_UNDER_NAV_TOP_CLASS = 'top-[calc(var(--app-nav-row)+var(--app-nav-rule)+env(safe-area-inset-top))]';

/** Between `md` and `lg` a labelled tab is `px-2.5`, not `px-3`: at 768 the
 *  five labelled tabs, Upload and the icon-only session pill were 15px over
 *  and the end of Settings was cut. */
export function navTabClass(active: boolean): string {
  return `flex items-center gap-1.5 shrink-0 px-1.5 md:px-2.5 lg:px-3 py-3 ${NAV_MIN_TAP_HEIGHT_CLASS} rounded-none transition-colors ${
    active
      ? 'text-accent bg-accent-tint'
      : 'text-ink-dim hover:text-ink-hover hover:bg-surface'
  }`;
}

/** Upload a PDF in the menu bar (#1019): an idle tab's target and colours, bordered to read as an action. */
export function navActionClass(): string {
  return `${navTabClass(false)} border border-line ml-1`;
}

/** Whether a nav tab reads as the current one on `pathname`. Home owns `/`
 *  since #278 and the catalog's address (`/browse`, Home with the catalog in
 *  view; there is no Browse tab since #1019), so both match exactly; Setlists
 *  also owns `/setlist/*`. Settings also owns the four public pages
 *  (About, How it works, Privacy, Terms): About is reached from Settings, and
 *  signed in they open under this nav with no tab of their own. */
export function isNavTabActive(tabPath: string, pathname: string): boolean {
  if (tabPath === '/') return pathname === '/' || pathname === CATALOG_ADDRESS;
  if (tabPath === '/setlists') return pathname === '/setlists' || pathname.startsWith('/setlist/');
  if (tabPath === '/settings' && isPublicPagePath(pathname)) return true;
  return pathname.startsWith(tabPath);
}

/** The Groove Sync session pill (#179). Quiet in the live colours while
 *  leading or following. Prominent for an offer to follow: filled in the
 *  accent, the same tokens as the app's primary buttons, since on a page
 *  with the nav the pill is the offer. Both are one size, so the row's width
 *  below `lg`, where the pill is an icon alone, does not depend on which.
 *  Icon alone up to 1024px, not just on a phone: at 768 and 820 the words
 *  pushed Forge Songs and Settings out of the tab row. */
export function sessionPillClass(prominent: boolean): string {
  const colours = prominent
    ? 'bg-accent-strong border border-accent-strong hover:bg-accent-press rounded-full text-on-accent'
    : 'bg-live-tint border border-live-line hover:border-live rounded-full text-live';
  return `flex items-center gap-1.5 px-2 lg:px-3 py-1.5 ${NAV_MIN_TAP_HEIGHT_CLASS} ${colours} transition-colors`;
}

/** The pill's words, from `lg` (1024px) up. An offer names its leader, so it is cut
 *  short with an ellipsis at 8rem: a long name must not widen the row. */
export function sessionPillLabelClass(prominent: boolean): string {
  return prominent
    ? 'text-xs font-medium hidden lg:inline-block max-w-[8rem] truncate'
    : 'text-xs font-medium hidden lg:inline';
}
