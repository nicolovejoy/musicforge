/** doc(db, ...GLOBAL_SWITCHES_PATH) */
export const GLOBAL_SWITCHES_PATH = ['catalogMeta', 'switches'] as const;

/**
 * How long a start waits on a first read of either doc before treating it as
 * failed: the global doc reads as on, the account's own flag reads as
 * OWN_SWITCH_DEFAULT (on).
 */
export const GLOBAL_SWITCH_WAIT_MS = 2000;

/**
 * What an account's own flag reads when its doc is missing, says nothing
 * usable, or never answered. `true` (device library, Phase 3) is on for every
 * signed-in account: off needs a doc that says `false`. `false` would be
 * opt-in per account: on would need a doc that says `true`. The doc-missing
 * value and the give-up value both come from here, so they cannot differ.
 */
export const OWN_SWITCH_DEFAULT: boolean = true;

/**
 * Reads an account's own flag from its `renderFlags/<uid>` doc: the doc's
 * `renderOnDevice` when it is a boolean, else the default. A missing doc, a
 * missing field, a string, a number or null all read as the default.
 */
export function ownSwitchFromDoc(data: unknown, fallback: boolean = OWN_SWITCH_DEFAULT): boolean {
  if (typeof data !== 'object' || data === null) return fallback;
  const value = (data as Record<string, unknown>).renderOnDevice;
  return typeof value === 'boolean' ? value : fallback;
}

/** true = on. */
export interface GlobalSwitches {
  renderOnDevice: boolean;
  deviceLibrary: boolean;
  /** The held copy refresh: an unchanged Drive copy of a catalog chart is rewritten with the catalog's current Core. */
  heldCopyRefresh: boolean;
}

export const GLOBAL_SWITCHES_ON: GlobalSwitches = { renderOnDevice: true, deviceLibrary: true, heldCopyRefresh: true };

/**
 * Reads the global switches doc. Only the literal boolean `false` turns a
 * switch off: a missing doc, a missing field, a string, 0 or null all mean on.
 */
export function globalSwitchesFromDoc(data: unknown): GlobalSwitches {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return { ...GLOBAL_SWITCHES_ON };
  const doc = data as Record<string, unknown>;
  return {
    renderOnDevice: doc.renderOnDevice !== false,
    deviceLibrary: doc.deviceLibrary !== false,
    heldCopyRefresh: doc.heldCopyRefresh !== false,
  };
}

export interface SwitchInputs {
  signedIn: boolean;
  /** This account's own flag; null before its first snapshot. */
  own: boolean | null;
  /** The own flag gave up waiting (nothing arrived in time) and no value has arrived. */
  ownFailed: boolean;
  /** The global doc; null before its first snapshot. */
  global: GlobalSwitches | null;
  /** The global listener failed and no value has arrived. */
  globalFailed: boolean;
  /** What an own flag that gave up reads as. Left out, it is OWN_SWITCH_DEFAULT. */
  ownDefault?: boolean;
}

export interface ResolvedSwitches {
  renderOnDevice: boolean;
  deviceLibrary: boolean;
  known: boolean;
}

/**
 * Combines the account's own flag with the global doc. A failed read of the
 * global doc never turns anything off: with no value yet, a failure reads as
 * on and settled. A failed read of the account's own flag settles as
 * `ownDefault`, the value a missing doc reads as (OWN_SWITCH_DEFAULT unless
 * the caller says otherwise): after a give-up, an account turned off by its
 * own doc reads on until that doc arrives. For both, a value, once present,
 * wins over the failure flag.
 */
export function resolveSwitches(input: SwitchInputs): ResolvedSwitches {
  const { signedIn, own, ownFailed, global, globalFailed, ownDefault = OWN_SWITCH_DEFAULT } = input;
  const effective = global ?? GLOBAL_SWITCHES_ON;
  if (!signedIn) return { renderOnDevice: false, deviceLibrary: effective.deviceLibrary, known: true };
  const known = (own !== null || ownFailed) && (global !== null || globalFailed);
  // An own flag that gave up with no value reads as the default; a value wins.
  const ownValue = own ?? (ownFailed ? ownDefault : null);
  return {
    renderOnDevice: known && ownValue === true && effective.renderOnDevice,
    deviceLibrary: effective.deviceLibrary,
    known,
  };
}

/**
 * Whether both switch values are the server's for this sign-in, as Firestore
 * reports it. Settled (`known`) is not this: a give-up and a doc read from the
 * device's cache settle the switch, and either can say on while the server
 * says off. Confirmed implies settled. A chart draws on a settled value; the
 * one-time notice, which is stamped as seen, waits for a confirmed one (#1051).
 */
export function switchesConfirmed(input: { signedIn: boolean; ownFromServer: boolean; globalFromServer: boolean }): boolean {
  return !input.signedIn || (input.ownFromServer && input.globalFromServer);
}

/**
 * Whether the held copy refresh may run. Unlike the other two switches it
 * fails closed: it writes to a person's Drive with no prompt, so it is on only
 * when the server has answered for this person in this page load (`fromServer`)
 * and that answer leaves `heldCopyRefresh` on. No value, a failed or silent
 * read, a value only the device cache gave (it may predate a flip to off),
 * another person's value and signed out are all off. A copy left alone is
 * refreshed on a later pass, so off costs nothing. In the server's own doc a
 * missing key is still on: only the literal `false` is off.
 */
export function heldCopyRefreshSwitchOn(input: {
  uid: string | null;
  /** The global doc as the provider holds it; null before anything arrived. */
  global: { uid: string; value: GlobalSwitches | null; fromServer: boolean } | null;
}): boolean {
  const { uid, global } = input;
  return uid !== null && global !== null && global.uid === uid && global.fromServer
    && global.value !== null && global.value.heldCopyRefresh;
}

/** The console line for the account's own flag giving up with no value; it ends with what the flag then reads as. */
export function ownFlagGiveUpLine(fallback: boolean = OWN_SWITCH_DEFAULT): string {
  return `[switch] own flag: no value after ${GLOBAL_SWITCH_WAIT_MS / 1000} s, reading ${fallback ? 'on' : 'off'}`;
}

/** The console line for a change in the global switches, or null when there is nothing to say. */
export function globalSwitchesLine(prev: GlobalSwitches | null, next: GlobalSwitches): string | null {
  const off: string[] = [];
  if (!next.renderOnDevice) off.push('render on device');
  if (!next.deviceLibrary) off.push('device library');
  if (!next.heldCopyRefresh) off.push('held copy refresh');
  if (off.length > 0) {
    if (prev && prev.renderOnDevice === next.renderOnDevice && prev.deviceLibrary === next.deviceLibrary && prev.heldCopyRefresh === next.heldCopyRefresh) return null;
    return `[switch] off: ${off.join(', ')}`;
  }
  if (prev && (!prev.renderOnDevice || !prev.deviceLibrary || !prev.heldCopyRefresh)) return '[switch] all on';
  return null;
}
