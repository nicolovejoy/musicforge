/**
 * The render-on-device switch (Task 2.8) — the CONSUMER half.
 *
 * One boolean per signed-in user: true moves this user's charts from the
 * server compile to engraving in the browser (the score mirror, Drive wins
 * over hosted, the bundle importer writes hosted charts to Drive). On for
 * every signed-in user (device library, Phase 3); one account is turned off by
 * a `renderFlags/<uid>` doc that says `renderOnDevice: false`, written by an
 * admin route, never by a Settings toggle. A global doc,
 * `catalogMeta/switches`, can turn it off for everyone at once, and it carries
 * a second switch for the device library (see below).
 *
 * This file must stay free of Firestore: consumers' specs mock AuthContext but
 * not `@/firebase`, which initializes Firebase at import and fails on CI. The
 * subscription lives in RenderSwitchProvider.tsx, which only main.tsx imports
 * (same split as SongAnnotationsContext / SongAnnotationsProvider).
 */
import { createContext, useContext } from 'react';

/**
 * False outside a provider, signed out, before both first snapshots (the
 * account's own flag and the global doc; a failed or silent global read, or a
 * silent own flag, counts as arrived and reads on), when the account's own doc
 * says `renderOnDevice: false`, or when the global doc does. A missing own doc
 * is on.
 */
export const RenderSwitchContext = createContext<boolean>(false);

export function useRenderSwitch(): boolean {
  return useContext(RenderSwitchContext);
}

/**
 * Whether the switch's value is settled for the current user: signed out, or
 * both first snapshots have arrived (the global doc's read counts once it has
 * failed or stayed silent for two seconds, the own flag's once it has stayed
 * silent as long). False only in the gap between sign-in and those snapshots,
 * when `useRenderSwitch()` reads off for a user who may be on.
 * True outside a provider, so a consumer rendered alone never waits.
 */
export const RenderSwitchKnownContext = createContext<boolean>(true);

export function useRenderSwitchKnown(): boolean {
  return useContext(RenderSwitchKnownContext);
}

/**
 * Whether both docs are the server's, as Firestore reports it, since this user
 * signed in: a value that gave up, or that came from the device's cache and the
 * server has not repeated, is settled but not confirmed. Confirmed implies
 * settled (`useRenderSwitchKnown`). Stays true once true, so a
 * dropped connection does not take it back. Only the device-render notice
 * reads it; nothing that draws a chart waits for it.
 * True outside a provider and signed out, so a consumer rendered alone never waits.
 */
export const SwitchesConfirmedContext = createContext<boolean>(true);

export function useSwitchesConfirmed(): boolean {
  return useContext(SwitchesConfirmedContext);
}

/**
 * The device library's global switch (`catalogMeta/switches`, `deviceLibrary`).
 * True outside a provider, signed out, and unless the global doc says
 * `deviceLibrary: false`. It follows the global doc alone, so it does not wait
 * for the account's own flag; a failed read of the doc never turns it off.
 */
export const DeviceLibrarySwitchContext = createContext<boolean>(true);

export function useDeviceLibrarySwitch(): boolean {
  return useContext(DeviceLibrarySwitchContext);
}

/**
 * The held copy refresh's global switch (`catalogMeta/switches`,
 * `heldCopyRefresh`): an unchanged Drive copy of a catalog chart follows the
 * catalog. Like the device library's switch it follows the global doc alone,
 * but it fails closed, because the refresh writes to a person's Drive with no
 * prompt: true only once the server has answered for this person in this page
 * load and did not say `heldCopyRefresh: false`. False outside a provider,
 * signed out, before the doc arrives, after a failed or silent read, and on a
 * value only the device cache gave. The refresh also needs render on device
 * and the device library on.
 */
export const HeldCopyRefreshSwitchContext = createContext<boolean>(false);

export function useHeldCopyRefreshSwitch(): boolean {
  return useContext(HeldCopyRefreshSwitchContext);
}
