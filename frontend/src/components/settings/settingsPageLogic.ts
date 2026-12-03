/**
 * Pure summary strings for the #410 A1 Settings page. Every collapsed row
 * still answers the question it replaced, so the sub-line is derived here
 * (and tested here) rather than assembled inline in JSX.
 */
import { LISTEN_SERVICES, type ListenService } from '@/utils/listenLink';
import type { ThemePreference } from '@/utils/theme';
import type { Transposition } from '@/types/catalog';
import type { ChartLayout } from '@/utils/chartLayout';
import { CHART_VIEWING_COPY } from './chartViewingCopy';
import { accountIdentity, isAppleRelayEmail } from './accountIdentityLogic';

export type SettingsSheetId = 'chart' | 'bands' | 'library' | 'account';

export const ACCOUNT_SUMMARY = 'Publisher name · email updates · sign out';

/** The Library and storage row's sub-line. Names only what the sheet will show
 *  (StorageSection renders nothing signed out, LibraryUpdatesSection nothing
 *  off the render switch; Offline charts always shows), in the sheet's order. */
export function librarySummary({ drive, updates }: { drive: boolean; updates: boolean }): string {
  const parts = [...(drive ? ['Google Drive'] : []), ...(updates ? ['library updates'] : []), 'offline charts'];
  const line = parts.join(' · ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** #569: the Dashboard row's sub-line. The row itself only renders for the
 *  two accounts `isDashboardViewer` allows, so this never reaches a user who
 *  would follow it into the component's own "not allowed" state. */
export const DASHBOARD_SUMMARY = 'Usage, people, errors';

/** #557: the Settings page's own Sign Out (the Account sheet keeps its one),
 *  and the line under the identity when the Drive connection is live. */
export const SIGN_OUT_LABEL = 'Sign Out';
export const DRIVE_CONNECTED_LABEL = 'Connected to Google Drive';

/** The fine print at the top of Settings, on every width: which build is
 *  running. The masthead used to carry it, on wide screens only. */
export function buildStampLine(buildTime: string): string {
  return `Built ${buildTime}`;
}

/** #563: the Appearance row. Reader-facing names are Paper and Studio, never
 *  light and dark; the values are `ThemePreference`'s stored forms. */
export const APPEARANCE_LABEL = 'Appearance';
export const APPEARANCE_HELP = 'Kept on this device only.';
export const APPEARANCE_CHOICES: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: 'light', label: 'Paper' },
  { value: 'dark', label: 'Studio' },
  { value: 'system', label: 'System' },
];

export function identityLine(user: { displayName?: string | null; email?: string | null } | null): string {
  // #628: a relay account reads as its name and "Signed in with Apple".
  if (isAppleRelayEmail(user?.email)) {
    const { primary, secondary } = accountIdentity(user);
    return `${primary} · ${secondary}`;
  }
  const name = user?.displayName?.trim() || '';
  const email = user?.email?.trim() || '';
  return [name, email].filter(Boolean).join(' · ');
}

export function chartOptionsSummary(
  printNoteNames: boolean,
  multiMeasureChords: boolean,
  listen: ListenService,
  // #197: the account instrument's transposition; a C instrument adds no
  // pitch segment (the sheet offers it no row).
  transposition: Transposition = 'C',
  barstockWrittenPitch: boolean = true,
  // #987: the two layout preferences. Each adds a segment only when set, so
  // with neither set the text is exactly what it was.
  extra: { chartLayout?: ChartLayout; hideLyrics?: boolean } = {},
): string {
  const listenLabel = LISTEN_SERVICES.find(s => s.id === listen)?.label ?? String(listen);
  const chordSymbols = multiMeasureChords ? 'Chords on change' : 'Chords every bar';
  const pitch = CHART_VIEWING_COPY.writtenPitch;
  const segments = [
    `Note names ${printNoteNames ? 'on' : 'off'}`,
    chordSymbols,
    ...(transposition !== 'C' ? [barstockWrittenPitch ? pitch.summaryOn : pitch.summaryOff] : []),
    ...(extra.chartLayout && extra.chartLayout !== 'spacious'
      ? [CHART_VIEWING_COPY.layoutSummary[extra.chartLayout]]
      : []),
    ...(extra.hideLyrics ? [CHART_VIEWING_COPY.hideLyrics.summary] : []),
    listenLabel,
  ];
  return segments.join(' · ');
}

export function bandsSummary(groups: { name: string }[], loaded: boolean): string {
  if (groups.length > 0) return groups.map(g => g.name).join(', ');
  // #334: an empty array during the first sync is not "no bands".
  return loaded ? 'No bands yet' : '';
}

/** The About row opens the public About page; its sub-line names the four
 *  public pages (About, How it works, Privacy, Terms). */
export const ABOUT_SUMMARY = 'Who makes it · How it works · Privacy · Terms';
