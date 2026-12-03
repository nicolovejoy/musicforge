/**
 * Device library, Phase 3: the one-time notice "Charts now draw on your
 * device". Once per account, not per device: "seen" is the profile field
 * `deviceRenderNoticeSeenAt`, so a second device fills quietly.
 *
 * Two questions, kept apart. Owed: is this account due the notice at all.
 * Held back: may it show right now. Held back is not seen: the notice shows
 * when the way is clear, and a chart opened while it is up hides it until the
 * chart closes.
 */

/** The notice's name on the modal stack, so it can ask whether any other dialog is open. */
export const DEVICE_RENDER_NOTICE_DIALOG_ID = 'device-render-notice';

/**
 * The account is owed the notice: on the switch, the device library on, both
 * as the server says, a loaded profile with no seen stamp, not closed in this
 * page load.
 *
 * Owed only when what it says is true (ruled 2026-11-21). The notice says the
 * app "keeps Eric's charts on this device" and that "new and changed charts
 * arrive by themselves": both are the device library's doing, so with the
 * device library off for everyone (`catalogMeta/switches`, `deviceLibrary:
 * false`) the notice waits, unstamped, and is owed when it comes back on. For
 * the same reason it waits for the server's word on both switches (#1051): a
 * cached doc or a give-up can say on while the server says off. A start that
 * cannot reach the server shows no notice until it does.
 */
export function deviceRenderNoticeOwed({ switchesConfirmed, switchOn, deviceLibraryOn, profile, closedThisLoad }: {
  /** Both switch docs are the server's, as Firestore reports it. Implies that the switch is settled. */
  switchesConfirmed: boolean;
  switchOn: boolean;
  /** The device library's global switch. */
  deviceLibraryOn: boolean;
  /** null while the profile is loading or absent. */
  profile: { deviceRenderNoticeSeenAt?: string | null } | null;
  closedThisLoad: boolean;
}): boolean {
  if (!switchesConfirmed || !switchOn || !deviceLibraryOn || profile === null || closedThisLoad) return false;
  return profile.deviceRenderNoticeSeenAt == null;
}

/**
 * Nothing opens by itself over a chart (open, or being opened), a direct link,
 * Updated Charts, the print route, SongForge, Settings or another dialog.
 *
 * `/song/` is held back so a direct link never shows the notice and then opens
 * a chart under it. `/settings` is held back whole: a Settings sheet is state
 * inside the page that App cannot see, and "Library and storage" reopens by
 * itself on the return from Google's consent. `otherDialogOpen` is any modal
 * dialog but the notice itself, whoever owns it (ruled 2026-11-21).
 */
export function deviceRenderNoticeHeldBack({ chartOpen, chartLoading, whatsNewOpen, otherDialogOpen, pathname }: {
  chartOpen: boolean;
  /** A chart is being opened: its loading overlay or the Spin overlay is up. */
  chartLoading: boolean;
  whatsNewOpen: boolean;
  otherDialogOpen: boolean;
  pathname: string;
}): boolean {
  return (
    chartOpen
    || chartLoading
    || whatsNewOpen
    || otherDialogOpen
    || pathname.startsWith('/song/')
    || pathname.endsWith('/print')
    || pathname.startsWith('/songforge')
    || pathname === '/settings'
  );
}
