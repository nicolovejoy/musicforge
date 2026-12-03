// #410 A1: Account owns identity, the email lists (#398), the publisher name,
// the song-preference reset (#202/#447/#462) and Sign Out. Google Drive lives
// in the Library and storage sheet.
import { useId, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import type { SongSummary } from '@/types/catalog';
import { Modal } from '../Modal';
import { MailingListsSettingsSection } from '../MailingListsSettingsSection';
import { PublisherNameRow } from './PublisherNameRow';
import { SettingsSheet } from './SettingsSheet';
import { SIGN_OUT_LABEL } from './settingsPageLogic';
import {
  affectedCharts, resetChartsConfirmText, resetChartsBadgeCount, resetChartsDisabled,
  RESET_CHARTS_LABEL, type AffectedChart,
} from './resetChartsLogic';
import { accountIdentity } from './accountIdentityLogic';
import { ConfirmEmailLine } from '../ConfirmEmailLine';
import emailConfirmCopy from '@/content/emailConfirm.json';

/** #462: a real dialog (not window.confirm) so it can always list what it's
 * about to clear, plus a standalone BarStock line (never a chart row — #447).
 * Chrome comes from the shared Modal (#465), which wires useDialogChrome. */
function ResetChartsConfirmDialog({
  charts, hasBarstockDefaults, resetting, error, onCancel, onConfirm,
}: {
  charts: AffectedChart[]; hasBarstockDefaults: boolean; resetting: boolean; error: string | null;
  onCancel: () => void; onConfirm: () => void;
}) {
  const titleId = useId();
  return (
    <Modal
      onClose={onCancel}
      titleId={titleId}
      backdropTestId="reset-charts-confirm-backdrop"
      panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-md max-h-[85vh] overflow-auto shadow-2xl"
    >
      <div className="p-4 border-b border-line">
        <h3 id={titleId} className="text-lg font-bold text-ink-strong">{resetChartsConfirmText(charts.length, hasBarstockDefaults)}</h3>
      </div>
      {(charts.length > 0 || hasBarstockDefaults) && (
        <ul className="p-4 space-y-1 text-sm">
          {charts.map((chart) => (
            <li key={chart.id} className="flex justify-between gap-3">
              <span className="text-ink-strong truncate">{chart.title}</span>
              <span className="text-ink-faint flex-shrink-0">{chart.aspects.join(', ')}</span>
            </li>
          ))}
          {hasBarstockDefaults && <li className="flex justify-between gap-3"><span className="text-ink-strong">BarStock default settings</span></li>}
        </ul>
      )}
      {error && <p role="alert" className="px-4 pb-2 text-sm text-red-600">{error}</p>}
      <div className="p-4 border-t border-line flex gap-2">
        <button onClick={onCancel} className="flex-1 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium transition-colors">Cancel</button>
        <button onClick={onConfirm} disabled={resetting} className="flex-1 py-2 bg-danger-tint hover:bg-red-500/20 border-2 border-danger-line text-danger rounded-none font-medium transition-colors disabled:opacity-50">
          {resetting ? 'Resetting…' : 'Reset'}
        </button>
      </div>
    </Modal>
  );
}

function ResetChartsSection({ catalog }: { catalog: readonly SongSummary[] }) {
  const { profile, resetAllSongPreferences } = useUserProfile();
  const [resetting, setResetting] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  // #461/#462: empty catalog can't resolve titles/collapse the #223 dual-write — hide + disable.
  const catalogReady = catalog.length > 0;
  const charts = useMemo(() => affectedCharts(profile, catalog), [profile, catalog]);
  const hasBarstockDefaults = Boolean(profile?.barstockDefaults);
  const badgeCount = resetChartsBadgeCount(charts.length, hasBarstockDefaults);
  const disabled = resetting || resetChartsDisabled(catalogReady, badgeCount);

  const openConfirm = () => { setResetError(null); setShowConfirm(true); };

  // Closes the dialog only on success (#462) — a failed write leaves the
  // dialog open with an error and Reset re-enabled so the user can retry
  // without re-reading the confirm text or re-triggering the sweep by hand.
  const handleConfirm = async () => {
    setResetting(true);
    try {
      await resetAllSongPreferences();
      setShowConfirm(false);
    } catch {
      setResetError('Reset failed. Check your connection and try again.');
    } finally {
      setResetting(false);
    }
  };

  const showLoadingHint = !catalogReady && (charts.length > 0 || hasBarstockDefaults);

  return (
    <div className="space-y-2">
      {/* Two lines, taller: the action on top, the aspects it clears below in a
          smaller face. The full sentence stays as the accessible name. The
          confirm dialog lists every chart, so the old "Show the N charts this
          affects" expander is gone. */}
      <button onClick={openConfirm} disabled={disabled} aria-label={RESET_CHARTS_LABEL}
        className="w-full flex items-center justify-between gap-4 px-4 py-5 bg-danger-tint hover:bg-red-500/20 rounded-none border-2 border-danger-line text-danger transition-colors disabled:opacity-50">
        <span className="flex flex-col items-start text-left">
          <span className="font-medium">Reset all charts to defaults</span>
          <span className="text-sm opacity-80">keys, octaves, settings</span>
        </span>
        <span aria-hidden="true" className="text-sm tabular-nums">{catalogReady ? badgeCount : '…'}</span>
      </button>
      {showLoadingHint && <p className="text-sm text-ink-muted px-1">Loading catalog…</p>}
      {showConfirm && (
        <ResetChartsConfirmDialog charts={charts} hasBarstockDefaults={hasBarstockDefaults} resetting={resetting} error={resetError}
          onCancel={() => setShowConfirm(false)} onConfirm={handleConfirm} />
      )}
    </div>
  );
}

export function AccountSheet({ onClose, catalog }: { onClose: () => void; catalog: readonly SongSummary[] }) {
  const { user, signOut, needsEmailConfirmation } = useAuth();
  const identity = accountIdentity(user);
  return (
    <SettingsSheet title="Account" onClose={onClose} wide>
      {/* #1097: an unconfirmed email-and-password account is asked first. */}
      <ConfirmEmailLine />
      <div className="p-4 bg-surface rounded-none border-2 border-line">
        {/* An account with no display name (email sign-in) must not read
            "Unknown" — the email is the identity, and it is shown once. An
            Apple private-relay address is never shown as the email (#628). */}
        <p className="text-ink-strong truncate">{identity.primary}</p>
        {identity.secondary ? <p className="text-ink-muted text-sm truncate">{identity.secondary}</p> : null}
      </div>
      <div className="space-y-2">
        <MailingListsSettingsSection />
        {needsEmailConfirmation === true && <p className="text-sm text-ink-muted px-1">{emailConfirmCopy.mailWaits}</p>}
      </div>
      {user && <PublisherNameRow defaultDisplayName={user.displayName ?? ''} />}
      <ResetChartsSection catalog={catalog} />
      {/* Sign Out sits apart from the reset above it — both are red, and on an
          iPad they read as one block without the rule and the gap. */}
      <div className="mt-8 pt-6 border-t-2 border-line">
        <button onClick={signOut} className="w-full flex items-center justify-between p-4 bg-danger-tint hover:bg-red-500/20 rounded-none border-2 border-danger-line text-danger transition-colors">
          <span>{SIGN_OUT_LABEL}</span>
        </button>
      </div>
    </SettingsSheet>
  );
}
