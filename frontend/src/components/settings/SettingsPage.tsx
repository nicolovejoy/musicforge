// #410 A1: the rows, their sheets, one identity line. The page owns only the
// sheet-open state; the instrument picker stays mounted in App, which already
// owns it. The About row navigates to the public About page. The page is rows
// only: Drive, Library updates and Offline charts sit in the Library and
// storage sheet, Publisher name in Account.
import { startTransition, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PiGoogleDriveLogoFill } from 'react-icons/pi';
import { useAuth } from '@/contexts/AuthContext';
import { useStorage } from '@/contexts/StorageContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useGroups } from '@/contexts/GroupsContext';
import { useLibrarySheetContents } from '@/hooks/useLibrarySheetContents';
import { getInstrumentById, type SongSummary } from '@/types/catalog';
import {
  ABOUT_SUMMARY,
  ACCOUNT_SUMMARY,
  DASHBOARD_SUMMARY,
  DRIVE_CONNECTED_LABEL,
  librarySummary,
  SIGN_OUT_LABEL,
  bandsSummary,
  buildStampLine,
  chartOptionsSummary,
  identityLine,
  type SettingsSheetId,
} from './settingsPageLogic';
import { isDashboardViewer } from '../dashboardShared';
import { SettingsRow } from './SettingsRow';
import { NewVersionLine } from '../NewVersionLine';
import { ChartOptionsSheet } from './ChartOptionsSheet';
import { BandsSheet } from './BandsSheet';
import { LibraryStorageSheet } from './LibraryStorageSheet';
import { AccountSheet } from './AccountSheet';

// Baked in by vite.config.ts: the build's date and time, Pacific.
declare const __BUILD_TIME__: string;

interface SettingsPageProps {
  instrumentLabel: string;
  onOpenInstrumentPicker: () => void;
  catalog: readonly SongSummary[];
  /** The catalog's last fetch succeeded; a library import reads the hosted holdings from it. */
  shelfReady?: boolean;
  /** Open the Library and storage sheet on mount: the return from Google's Drive consent. */
  openLibraryOnMount?: boolean;
  onLibraryOpened?: () => void;
}

export function SettingsPage({
  instrumentLabel, onOpenInstrumentPicker, catalog, shelfReady = false,
  openLibraryOnMount = false, onLibraryOpened,
}: SettingsPageProps) {
  const { user, signOut } = useAuth();
  // #557: the same status StorageSection reads; the badge shows only while
  // the connection is live.
  const driveConnected = useStorage().status === 'connected';
  const {
    profile,
    printNoteNames,
    multiMeasureChords,
    barstockWrittenPitch,
    listenService,
    chartLayout,
    hideLyricsPreference,
  } = useUserProfile();
  // #197: the summary's pitch segment exists only for a transposing instrument.
  const transposition = (profile?.instrument ? getInstrumentById(profile.instrument)?.transposition : undefined) ?? 'C';
  const { groups, loaded } = useGroups();
  const navigate = useNavigate();
  const library = useLibrarySheetContents();
  const [sheet, setSheet] = useState<SettingsSheetId | null>(() => openLibraryOnMount ? 'library' : null);
  const libraryReturnConsumed = useRef(false);
  useEffect(() => {
    if (!openLibraryOnMount || libraryReturnConsumed.current) return;
    libraryReturnConsumed.current = true;
    onLibraryOpened?.();
    if (sheet !== 'library') startTransition(() => setSheet('library'));
  }, [openLibraryOnMount, onLibraryOpened, sheet]);

  const close = () => setSheet(null);
  const line = identityLine(user);

  return (
    <div className="max-w-md mx-auto py-8 space-y-3">
      <div className="mb-6">
        <h2 className="text-xl font-bold text-ink-hover">Settings</h2>
        {line && <p className="text-sm text-ink-muted mt-1">{line}</p>}
        {driveConnected && (
          <p className="text-sm text-ink-muted mt-1 flex items-center gap-1.5">
            <PiGoogleDriveLogoFill aria-hidden="true" className="shrink-0" />
            <span>{DRIVE_CONNECTED_LABEL}</span>
          </p>
        )}
        {/* Fine print, last of the subtitles, at every width. */}
        <p className="text-[10px] text-ink-muted mt-2" data-testid="settings-build-stamp">{buildStampLine(__BUILD_TIME__)}</p>
        <NewVersionLine className="mt-2" />
      </div>

      <SettingsRow label="Instrument" value={instrumentLabel} onClick={onOpenInstrumentPicker} />
      <SettingsRow
        label="Chart Viewing Options"
        summary={chartOptionsSummary(!!printNoteNames, !!multiMeasureChords, listenService, transposition, barstockWrittenPitch ?? true, { chartLayout, hideLyrics: hideLyricsPreference })}
        onClick={() => setSheet('chart')}
      />
      <SettingsRow label="Bands" summary={bandsSummary(groups, loaded)} onClick={() => setSheet('bands')} />
      <SettingsRow label="Library and storage" summary={librarySummary(library)} onClick={() => setSheet('library')} />
      <SettingsRow label="Account" summary={ACCOUNT_SUMMARY} onClick={() => setSheet('account')} />
      <SettingsRow
        label="About"
        summary={ABOUT_SUMMARY}
        onClick={() => navigate('/about')}
      />
      {/* #569: last, and only for the two entitled accounts — so the rows
          above keep the exact order everyone else has always seen. Navigates
          rather than opening a sheet: the dashboard is a full route
          (`/dashboard`), not one of the settings sheets. */}
      {isDashboardViewer(user?.uid) && (
        <SettingsRow
          label="Dashboard"
          summary={DASHBOARD_SUMMARY}
          onClick={() => navigate('/dashboard')}
        />
      )}

      {/* #557: last on the page, apart from the rows, same handler and danger
          styling as the Account sheet's (which stays). */}
      {user && (
        <div className="mt-8 pt-6 border-t-2 border-line">
          <button onClick={signOut} className="w-full flex items-center justify-between p-4 bg-danger-tint hover:bg-red-500/20 rounded-none border-2 border-danger-line text-danger transition-colors">
            <span>{SIGN_OUT_LABEL}</span>
          </button>
        </div>
      )}

      {sheet === 'chart' && <ChartOptionsSheet onClose={close} />}
      {sheet === 'bands' && <BandsSheet onClose={close} />}
      {sheet === 'library' && <LibraryStorageSheet onClose={close} catalog={catalog} shelfReady={shelfReady} />}
      {sheet === 'account' && <AccountSheet onClose={close} catalog={catalog} />}
    </div>
  );
}
