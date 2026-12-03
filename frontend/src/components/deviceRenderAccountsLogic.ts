// Pure logic behind the dashboard's "Render on device, by account" panel
// (#1051): per account, the render switch, the device-render notice, a library
// release held in Drive, and the path its charts should be on. The reads are
// in useDeviceRenderAccounts.ts; nothing here reaches Firestore.
//
// An account's own flag (`renderFlags/<uid>`) is read for every account the
// rules let the dashboard read (the two dashboard uids, once those rules are
// deployed): that is the exact switch. For an account whose flag could not be
// read (before the rules deploy, or offline), the switch is worked out from dated signs. With none it is not known:
// OWN_SWITCH_DEFAULT, unless a flag nobody here can read says otherwise.
import { OWN_SWITCH_DEFAULT, ownSwitchFromDoc, resolveSwitches, type GlobalSwitches } from '@/contexts/globalSwitchLogic';
import type { LastImportedRelease } from '@/types/userProfile';
import { pacificTime } from './dashboardShared';
import { pacificDay, type TelemetryDoc } from './usageDashboardLogic';

/** The fields of one account's profile the panel reads. */
export type AccountProfile =
  | {
      kind: 'read';
      createdAt: Date;
      /** `deviceRenderNoticeSeenAt`, an ISO string in UTC. */
      noticeSeenAt: string | undefined;
      lastImportedRelease: LastImportedRelease | undefined;
    }
  /** No profile doc. */
  | { kind: 'none' }
  | { kind: 'failed' };

export interface AccountSeen {
  uid: string;
  lastSeen: Date;
}

/** What an account's own beacons say it drew, over the 48h stream. */
export interface Drawn {
  /** Charts drawn on the device. */
  here: number;
  /** Charts the server drew. */
  server: number;
  /** The newest row only an account on the switch sends: a chart drawn here, or a fallback. */
  lastOnDevicePath: Date | undefined;
}

/** An own flag as the app reads it; `set` is whether the doc held a boolean. */
export interface OwnFlag {
  on: boolean;
  set: boolean;
  /** The doc's `setAt` (the admin route writes it); undefined when the doc has none. */
  setAt?: Date;
}

/**
 * A row that contradicts its own flag (#1051's known edges). Both need the
 * flag's `setAt`, so the order is known: without it, a sign before the flag
 * went off and one after look the same.
 * - `drewWhileOff`: off by its own doc, yet a device-path row came after the
 *   doc was set: a start that read on before the doc arrived.
 * - `noticeWhileOff`: off by its own doc, yet the notice was closed after the
 *   doc was set.
 */
export type Edge =
  | { kind: 'drewWhileOff'; at: Date }
  | { kind: 'noticeWhileOff'; at: Date };

export type Notice =
  /** The profile read failed or has not finished. */
  | { kind: 'unread' }
  | { kind: 'noProfile' }
  | { kind: 'notSeen' }
  /** `at` is undefined when the stamp is not a date. */
  | { kind: 'seen'; at: Date | undefined }
  /** Stamped as the profile was made, by its time: taken as never shown. */
  | { kind: 'signUp' };

/** The account's own switch; the global doc is not in it. */
export type SwitchState =
  /** Its own flag was read: exact. */
  | ({ kind: 'own' } & OwnFlag)
  /** Its own flag could not be read (before the rules deploy, or offline); this is the newest sign it was on. */
  | { kind: 'onAsOf'; at: Date; by: 'path' | 'notice' | 'import' }
  /** Its own flag could not be read and nothing says it was on: not known, `on` unless the flag says otherwise. */
  | { kind: 'default'; on: boolean }
  /** No flag, no sign, and the profile, where two of the signs are, was not read. */
  | { kind: 'unread' };

export type LibraryInDrive =
  | { kind: 'unread' }
  | { kind: 'noProfile' }
  | { kind: 'none' }
  | { kind: 'held'; tag: string; at: Date | undefined };

/** What draws Eric's charts. `drive`: its Drive copies where it has one; `rest` draws the others. */
export interface ExpectedPath {
  path: 'device' | 'drive' | 'server' | 'unknown';
  rest: 'device' | 'server';
  /** The switch behind it is only the default. */
  byDefault: boolean;
}

export interface DeviceRenderAccountRow extends AccountSeen {
  switchState: SwitchState;
  notice: Notice;
  library: LibraryInDrive;
  expected: ExpectedPath;
  drawn: Drawn | undefined;
  edges: Edge[];
}

export interface DeviceRenderSummary {
  /** Known to be on (a flag read, or a sign) with no notice stamp. */
  knownOnNotSeen: number;
  /** No stamp, and the switch is only the default: it may be on. */
  maybeOnNotSeen: number;
  /** Profile reads that failed. */
  profilesUnread: number;
  noProfile: number;
  /** Rows with at least one edge. */
  withEdges: number;
}

export interface DeviceRenderInput {
  accounts: readonly AccountSeen[];
  /** By uid; a uid left out has not been read yet. */
  profiles: Readonly<Record<string, AccountProfile | undefined>>;
  /** By uid, the own flags that could be read. */
  ownFlags: Readonly<Record<string, OwnFlag | undefined>>;
  /** The global doc; null when it could not be read (on, as in the app). */
  global: GlobalSwitches | null;
  drawn: ReadonlyMap<string, Drawn>;
  ownDefault?: boolean;
}

/** A stamp this close to the profile's `createdAt` is taken for the one
 *  `createProfile` writes: a guess, since `createdAt` is the server's clock
 *  and the stamp is the device's. */
export const SIGN_UP_STAMP_MS = 2 * 60 * 1000;

/** `2026-11-21 8:30 PM`, Pacific. The day is spelled out: a stamp stays on the profile for years. */
export function pacificDateTime(d: Date): string {
  return `${pacificDay(d)} ${pacificTime(d)}`;
}

function dateOf(iso: string): Date | undefined {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** The uid the server verified on a row; a uid given by the device join is not one. */
function verifiedUid(d: TelemetryDoc): string | undefined {
  return d.matchedByDevice ? undefined : d.uid?.trim() || undefined;
}

/** The accounts in the rows, latest seen first. */
export function accountsSeen(docs: readonly TelemetryDoc[]): AccountSeen[] {
  const byUid = new Map<string, Date>();
  for (const d of docs) {
    const uid = verifiedUid(d);
    if (!uid) continue;
    const prev = byUid.get(uid);
    if (!prev || d.receivedAt > prev) byUid.set(uid, d.receivedAt);
  }
  return [...byUid.entries()]
    .map(([uid, lastSeen]) => ({ uid, lastSeen }))
    .sort((a, b) => b.lastSeen.getTime() - a.lastSeen.getTime() || a.uid.localeCompare(b.uid));
}

export function drawnByAccount(docs: readonly TelemetryDoc[]): Map<string, Drawn> {
  const byUid = new Map<string, Drawn>();
  for (const d of docs) {
    if (d.event !== 'pdf_load_ok' && d.event !== 'engrave_fallback') continue;
    const uid = verifiedUid(d);
    if (!uid) continue;
    let drawn = byUid.get(uid);
    if (!drawn) byUid.set(uid, (drawn = { here: 0, server: 0, lastOnDevicePath: undefined }));
    const fallback = d.event === 'engrave_fallback';
    const here = !fallback && d.engravedHere === true;
    if (here) drawn.here++;
    else if (!fallback) drawn.server++;
    if ((here || fallback) && (!drawn.lastOnDevicePath || d.receivedAt > drawn.lastOnDevicePath)) {
      drawn.lastOnDevicePath = d.receivedAt;
    }
  }
  return byUid;
}

/** A Firestore Timestamp (anything with `toDate`) or a Date; else undefined. */
function stampOf(value: unknown): Date | undefined {
  const d = value instanceof Date
    ? value
    : typeof (value as { toDate?: unknown } | null)?.toDate === 'function'
      ? (value as { toDate: () => unknown }).toDate()
      : undefined;
  return d instanceof Date && !Number.isNaN(d.getTime()) ? d : undefined;
}

/** An own flag doc's data, through the app's reading of it. */
export function ownFlagFromDoc(data: unknown, fallback: boolean = OWN_SWITCH_DEFAULT): OwnFlag {
  const flag: OwnFlag = {
    on: ownSwitchFromDoc(data, fallback),
    set: ownSwitchFromDoc(data, true) === ownSwitchFromDoc(data, false),
  };
  const setAt = typeof data === 'object' && data !== null ? stampOf((data as Record<string, unknown>).setAt) : undefined;
  return setAt ? { ...flag, setAt } : flag;
}

/** What contradicts an own flag that says off, after the time it was set. */
export function edgesOf(flag: OwnFlag | undefined, drawn: Drawn | undefined, notice: Notice): Edge[] {
  if (!flag || !flag.set || flag.on || !flag.setAt) return [];
  const after = flag.setAt.getTime();
  const edges: Edge[] = [];
  if (drawn?.lastOnDevicePath && drawn.lastOnDevicePath.getTime() > after) {
    edges.push({ kind: 'drewWhileOff', at: drawn.lastOnDevicePath });
  }
  if (notice.kind === 'seen' && notice.at && notice.at.getTime() > after) {
    edges.push({ kind: 'noticeWhileOff', at: notice.at });
  }
  return edges;
}

export function noticeOf(profile: AccountProfile | undefined): Notice {
  if (profile?.kind === 'none') return { kind: 'noProfile' };
  if (profile?.kind !== 'read') return { kind: 'unread' };
  if (profile.noticeSeenAt === undefined) return { kind: 'notSeen' };
  const at = dateOf(profile.noticeSeenAt);
  if (at && Math.abs(at.getTime() - profile.createdAt.getTime()) <= SIGN_UP_STAMP_MS) return { kind: 'signUp' };
  return { kind: 'seen', at };
}

function libraryOf(profile: AccountProfile | undefined): LibraryInDrive {
  if (profile?.kind === 'none') return { kind: 'noProfile' };
  if (profile?.kind !== 'read') return { kind: 'unread' };
  const held = profile.lastImportedRelease;
  return held ? { kind: 'held', tag: held.tag, at: dateOf(held.importedAt) } : { kind: 'none' };
}

/**
 * The newest sign that an account's switch read on. Each of the three is
 * written only on the switch: a chart drawn here or a fallback (renderChart),
 * the notice closed (deviceRenderNoticeOwed), an import recorded on the
 * profile (useBundleImport).
 */
function newestSignOn(drawn: Drawn | undefined, notice: Notice, library: LibraryInDrive): SwitchState | undefined {
  return [
    { by: 'path' as const, at: drawn?.lastOnDevicePath },
    { by: 'notice' as const, at: notice.kind === 'seen' ? notice.at : undefined },
    { by: 'import' as const, at: library.kind === 'held' ? library.at : undefined },
  ]
    .flatMap(({ by, at }) => (at ? [{ kind: 'onAsOf' as const, at, by }] : []))
    .sort((a, b) => b.at.getTime() - a.at.getTime())[0];
}

/**
 * One row per account, and the counts. What the switches come to is the app's
 * own `resolveSwitches`: an own flag with no value here reads as the default,
 * as one that never answered does in the app.
 */
export function buildDeviceRenderAccounts(input: DeviceRenderInput): {
  rows: DeviceRenderAccountRow[];
  summary: DeviceRenderSummary;
} {
  const { accounts, profiles, ownFlags, global, drawn, ownDefault = OWN_SWITCH_DEFAULT } = input;
  const summary: DeviceRenderSummary = { knownOnNotSeen: 0, maybeOnNotSeen: 0, profilesUnread: 0, noProfile: 0, withEdges: 0 };
  const onForEveryone = global?.renderOnDevice !== false;
  const rows = accounts.map((account): DeviceRenderAccountRow => {
    const profile = profiles[account.uid];
    const ownDrawn = drawn.get(account.uid);
    const notice = noticeOf(profile);
    const library = libraryOf(profile);
    const flag = ownFlags[account.uid];
    const switchState: SwitchState = flag
      ? { kind: 'own', ...flag }
      : newestSignOn(ownDrawn, notice, library)
        ?? (notice.kind === 'unread' ? { kind: 'unread' } : { kind: 'default', on: ownDefault });

    const own = flag?.on ?? (switchState.kind === 'onAsOf' ? true : null);
    const { renderOnDevice, deviceLibrary } = resolveSwitches({
      signedIn: true, own, ownFailed: own === null, global, globalFailed: global === null, ownDefault,
    });
    const byDefault = onForEveryone && switchState.kind === 'default';
    const rest = renderOnDevice && deviceLibrary ? 'device' : 'server';
    let path: ExpectedPath['path'] = rest;
    // A switch that was not read decides nothing; on the switch, a release that was not read leaves it open too.
    if (onForEveryone && (switchState.kind === 'unread' || (renderOnDevice && library.kind === 'unread'))) path = 'unknown';
    else if (renderOnDevice && library.kind === 'held') path = 'drive';

    const edges = edgesOf(flag, ownDrawn, notice);
    if (edges.length > 0) summary.withEdges++;
    if (profile?.kind === 'failed') summary.profilesUnread++;
    if (profile?.kind === 'none') summary.noProfile++;
    if (notice.kind === 'notSeen') {
      if (byDefault) summary.maybeOnNotSeen++;
      else if (renderOnDevice) summary.knownOnNotSeen++;
    }
    return { ...account, switchState, notice, library, expected: { path, rest, byDefault }, drawn: ownDrawn, edges };
  });
  return { rows, summary };
}
