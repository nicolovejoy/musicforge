// Constants and formatters shared by the usage dashboard (`UsageDashboard.tsx`)
// and the person view (`PersonView.tsx`, #542). Non-component exports only —
// the shared presentational pieces live in DashboardPanels.tsx so
// react-refresh's only-export-components rule stays clean.

/** Only these accounts may read `telemetry` / `clientErrors` (firestore.rules
 *  enforces the same allowlist server-side; this gate is just honest UI).
 *  Gated on uid, not email: Eric signs in with Apple, whose token email is a
 *  rotatable private-relay address, not a stable identifier. */
export const DASHBOARD_UIDS = ['KzlTHsP7Q9YPiRPv7QkgT30S03X2', 'g4BfZQppeWcV1rVyLvvDf5rXka52']; // Nico, Eric

export function isDashboardViewer(uid: string | undefined): boolean {
  return !!uid && DASHBOARD_UIDS.includes(uid);
}

export const DAY_MS = 24 * 60 * 60 * 1000;
/** The Activity panel's and the person view's window, in days. */
export const WEEK_DAYS = 30;
export const WEEK_MS = WEEK_DAYS * DAY_MS;
/** Ceiling on the 30d streams. Exported so the tests can pin the cap-note
 *  behavior to the real number rather than a copy of it.
 *  Firestore rejects a structured query's `limit` over 10,000 with
 *  invalid-argument — PR #519 raised this to 20000 on 2026-09-13, which made
 *  the listener error on every load; `persistentLocalCache` quietly served
 *  the "Last 30d" column from IndexedDB instead of the server the whole time,
 *  masking the failure. Stay at or under 10,000. */
export const WEEK_LIMIT = 10000;

// --- Reader-facing copy (#547) ---------------------------------------------
// Dashboard strings that are more than a column heading live here, not inline
// in the components, so a wording change is one edit and the tests can quote
// the same constant.

export const DASHBOARD_COPY = {
  /** Groove Sync band cell when the `groups/{id}` doc no longer exists. */
  deletedBand: 'Deleted band',
  /** Tooltip on the Groove Sync "First song —" cell for an iPad-app lead:
   *  the iOS groove_lead beacon never carried a songTitle (the iOS app is retired). */
  firstSongNotSentByIpad: 'Not sent by the iPad app',
  /** The band-names lookup's failure note (`StreamError what=`). */
  bandNamesStream: 'Band names',
  /** People-list badge on a person some of whose rows were attributed by
   *  device (attributeByDevice). Same shape as the person view's
   *  "matched by name" badge. */
  matchedByDevice: 'matched by device',
  matchedByDeviceHint:
    'Some rows from this browser carried no account id; they are counted here because the same browser was signed in to this account elsewhere in the window',
  /** People-list badge on a device-person whose browser was signed in to
   *  more than one account in the window — its uid-less rows stay separate. */
  sharedDevice: (accounts: number) => `device shared by ${accounts} accounts`,
  sharedDeviceHint:
    'This browser was signed in to more than one account in the window, so its rows with no account are not attributed to either',
} as const;

// --- Drill-down (#399) ----------------------------------------------------
// Reader-facing words for the People table's person detail and the Chart load
// times bucket detail, and the labels that lead each line of their plain-text
// copies (dashboardDrillDownLogic.ts). One place, so the tests quote the same
// constants the components render.

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const DRILL_DOWN_COPY = {
  /** The disclosure button beside a person's name; the name stays a link to the person view. */
  personToggle: 'Details',
  personToggleLabel: (name: string) => `Details for ${name}`,
  personHeading: (name: string) => `${name}, last ${WEEK_DAYS} days`,
  bucketToggleLabel: (source: string) => `Show ${source} opens`,
  bucketHeading: (source: string) => `${source} opens`,
  songsHeading: 'Songs opened',
  instrumentsHeading: 'Instruments',
  devicesHeading: 'Devices',
  timingsHeading: 'Chart load times',
  recentHeading: (n: number) => `Last ${n} rows`,
  noSongs: 'No songs opened.',
  noInstruments: 'No instrument reported.',
  noDevices: 'No device ids on these rows.',
  noTimings: 'No chart opens reported in the last 48h.',
  timingsNote: 'From the last 48h; the 30d stream carries no load timings.',
  /** A percentile with its duration already formatted (`formatMs`). */
  p50: (ms: string) => `p50 ${ms}`,
  p95: (ms: string) => `p95 ${ms}`,
  noKey: 'no key',
  keys: (keys: string[]) => `keys ${keys.join(', ')}`,
  opens: (n: number) => plural(n, 'open', 'opens'),
  rows: (n: number) => plural(n, 'row', 'rows'),
  more: (n: number) => `${n.toLocaleString()} more`,
  unknownSong: 'Unknown song',
  noStatus: '—',
  statusCached: 'cached',
  statusCompiled: 'compiled',
  /** A pdf_load_ok the browser engraved (render on device): no server compile. */
  statusEngraved: 'engraved here',
  copy: 'Copy as text',
  copied: 'Copied',
  clipboardRefused: 'The browser refused the clipboard',
  // Labels that lead a line of the copied text.
  copySong: 'Song',
  copyInstrument: 'Instrument',
  copyDevice: 'Device',
  copyChartLoad: 'Chart load',
  copyChartLoadNone: 'none reported in the last 48h',
  copyRow: 'Row',
  copyBucketTitle: 'Chart load times',
} as const;

// --- People per week and newcomers (#479) ---------------------------------
// The Activity panel's two blocks computed from its own 30d stream:
// `peoplePerWeek` under the people-per-day strip, `newcomers` under the
// people table.

export const PEOPLE_PANEL_COPY = {
  perWeekHeading: 'People per week',
  weekColumn: 'Week of',
  peopleColumn: 'People',
  /** Beside a week the window cuts: the oldest, and the current one. */
  partialWeek: 'partial',
  windowTotal: (n: number) => `${n.toLocaleString()} ${n === 1 ? 'person' : 'people'} in the last ${WEEK_DAYS} days`,
  perWeekNote: `Weeks do not add up to the ${WEEK_DAYS}-day total: one person counts in every week they were active.`,
  newcomersHeading: `First seen in the last ${WEEK_DAYS} days`,
  newcomersNote: `First seen means first seen in this ${WEEK_DAYS}-day window, not the account's age: someone returning after a quiet month is listed too.`,
  noNewcomers: `Nobody first seen in the last ${WEEK_DAYS} days.`,
  nameColumn: 'Name',
  firstSeenColumn: 'First seen',
  lastSeenColumn: 'Last seen',
  providerColumn: 'Provider',
  sessionsColumn: 'Sessions',
  noProvider: '—',
} as const;

// --- Render on device panel -------------------------------------------------

export const RENDER_PANEL_COPY = {
  title: 'Render on device',
  empty: 'No engraved opens, fallbacks or imports in this window.',
  daysHeading: 'Per day (Pacific)',
  dayColumn: 'Day',
  engravedColumn: 'Engraved here',
  fallbackColumn: 'Server fallbacks (first per chart and reason, per session)',
  noFallbackReasons: 'No fallbacks.',
  reasonsHeading: 'Top fallback reasons',
  importsHeading: 'Bundle imports',
  noImports: 'No bundle imports in this window.',
  whenColumn: 'When',
  personColumn: 'Person',
  releaseColumn: 'Release',
  resultColumn: 'Result',
  durationColumn: 'Took',
  importResult: (added: number, revised: number, skipped: number) =>
    `${added.toLocaleString()} added, ${revised.toLocaleString()} revised, ${skipped.toLocaleString()} skipped`,
  importFailed: (kind: string) => `failed: ${kind}`,
  totals: (engraved: number, fallbacks: number) =>
    `${engraved.toLocaleString()} engraved, ${fallbacks.toLocaleString()} fallback${fallbacks === 1 ? '' : 's'}`,
} as const;

// --- Render on device, by account (#1051) ------------------------------------

const unlessOwnFlag = (defaultOn: boolean) =>
  defaultOn ? 'on unless its own flag says off' : 'off unless its own flag says on';

export const DEVICE_RENDER_COPY = {
  title: 'Render on device, by account',
  show: (n: number) => `Show accounts (${n.toLocaleString()})`,
  hide: 'Hide accounts',
  closed: `Reads the profile of each account seen in the last ${WEEK_DAYS} days.`,
  loading: 'Loading…',
  noAccounts: `No signed-in accounts seen in the last ${WEEK_DAYS} days.`,
  capped: `Some activity of the last ${WEEK_DAYS} days was not loaded, so an account may be missing.`,
  profilesUnread: (n: number) => `${plural(n, 'profile', 'profiles')} could not be read.`,
  // The values in force for everyone.
  forEveryone: 'For everyone',
  globalRender: (on: boolean) => `render on device ${on ? 'on' : 'off'}`,
  globalLibrary: (on: boolean) => `device library ${on ? 'on' : 'off'}`,
  globalFailed: 'the switches could not be read, so both count as on, as in the app',
  ownDefault: (on: boolean) => `an account with no flag of its own is ${on ? 'on' : 'off'}`,
  /** Shown while a switch is off for everyone: the edge it lets a reader spot. */
  offNowNote:
    'A switch is off for everyone now. When it went off is not recorded: a notice time later than that is a notice closed before the change reached the device.',
  knownOnNotSeen: (n: number) =>
    `Of the accounts seen in the last ${WEEK_DAYS} days, ${n.toLocaleString()} known to be on the switch ${n === 1 ? 'has' : 'have'} not seen the notice.`,
  /** The accounts whose switch is only the default, worded by which way the default goes. */
  maybeOnNotSeen: (n: number, defaultOn: boolean) =>
    `${n.toLocaleString()} more ${n === 1 ? 'has' : 'have'} not seen it and may be on: ${n === 1 ? 'its' : 'their'} own flag could not be read (${unlessOwnFlag(defaultOn)}).`,
  accountColumn: 'Account',
  switchColumn: 'Own switch',
  noticeColumn: 'Notice',
  libraryColumn: 'Library in Drive',
  expectedColumn: "Should draw Eric's charts",
  drewColumn: 'Drew, last 48h',
  unread: 'not read',
  noProfile: 'no profile',
  noProfiles: (n: number) => `${plural(n, 'account', 'accounts')} ${n === 1 ? 'has' : 'have'} no profile.`,
  none: '—',
  switchOwn: (on: boolean, set: boolean, setAt?: string) =>
    `${on ? 'on' : 'off'} (${set ? (setAt ? `own flag, set ${setAt}` : 'own flag') : 'no flag of its own'})`,
  /** #1051's two known edges, against an own flag that says off. */
  edgeDrewWhileOff: (at: string) => `drew on the device ${at}, after its flag went off`,
  edgeNoticeWhileOff: (at: string) => `closed the notice ${at}, after its flag went off`,
  withEdges: (n: number) =>
    `${plural(n, 'account', 'accounts')} off by ${n === 1 ? 'its' : 'their'} own flag used the device path or closed the notice after the flag was set.`,
  switchOnAsOf: (at: string, by: 'path' | 'notice' | 'import') =>
    `on as of ${at} (${{ path: 'used the device path', notice: 'saw the notice', import: 'imported' }[by]})`,
  switchDefault: (on: boolean) => `not known (${unlessOwnFlag(on)})`,
  noticeNotSeen: 'not seen',
  noticeSeen: (at: string | undefined) => (at ? `seen ${at}` : 'seen, time not readable'),
  noticeSignUp: (minutes: number) => `stamped at sign-up (within ${minutes} minutes)`,
  libraryHeld: (tag: string, at: string | undefined) => (at ? `${tag}, imported ${at}` : tag),
  pathDevice: 'the device',
  pathServer: 'the server',
  pathDrive: (rest: string) => `its Drive copies, ${rest} for the rest`,
  pathByDefault: (path: string) => `${path}, by the default`,
  drew: (here: number, server: number) => `${here.toLocaleString()} here, ${server.toLocaleString()} by the server`,
  notes:
    'An account\'s own flag is read from its flag doc, and then the switch is exact. Where the doc could not be read (before the rules '
    + 'deploy, or offline), the row shows the newest sign the account was on, or "not known"; one turned off since '
    + 'still shows "on as of". A line under an own flag that says off marks a chart drawn on the device, or the notice closed, '
    + 'after the flag was set (it needs the time the flag was set). "Library in Drive" is the last import recorded: it does not say the files or the Drive connection are '
    + 'still there. "Should draw" is worked out, not seen. "Drew" is what the account\'s devices reported: charts fetched ahead count, '
    + 'a chart that fell back counts as by the server and as a use of the device path, a Drive chart sent to the server as LilyPond and '
    + 'a chart opened from a saved setlist PDF report nothing, and the oldest rows are missing when the 48h stream is at its limit.',
} as const;

// --- Time formatting (Pacific on display, always) -------------------------

const timeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  hour: 'numeric',
  minute: '2-digit',
});

export const stampFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export function pacificTime(d: Date): string {
  return timeFormatter.format(d);
}
