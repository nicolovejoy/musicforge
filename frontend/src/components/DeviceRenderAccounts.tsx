// The dashboard's "Render on device, by account" panel (#1051). A thin shell
// over deviceRenderAccountsLogic.ts. Closed until asked for: opening it reads
// the profile of each account in the 30-day activity. Closing it drops them
// from the page; Firestore's local cache keeps what it read.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { OWN_SWITCH_DEFAULT } from '@/contexts/globalSwitchLogic';
import { EmptyNote, Panel } from './DashboardPanels';
import { DEVICE_RENDER_COPY } from './dashboardShared';
import {
  accountsSeen,
  buildDeviceRenderAccounts,
  drawnByAccount,
  pacificDateTime,
  SIGN_UP_STAMP_MS,
  type AccountSeen,
  type DeviceRenderAccountRow,
} from './deviceRenderAccountsLogic';
import { useDeviceRenderReads } from './useDeviceRenderAccounts';
import { groovePersonLabel, personKeyFor, personPath, type TelemetryDoc } from './usageDashboardLogic';

const C = DEVICE_RENDER_COPY;

interface DeviceRenderAccountsProps {
  /** Rows of the 30-day activity; the accounts come from these. */
  activity: TelemetryDoc[];
  /** The 48h slice, the only one with what was drawn. */
  recent: TelemetryDoc[];
  names: Record<string, string>;
  viewerUid: string | undefined;
  /** Both streams have answered, or the 48h one has failed. */
  loaded: boolean;
  /** The 48h stream failed: what was drawn is not known. */
  recentFailed: boolean;
  /** The 30-day activity was cut at its limit. */
  capped: boolean;
}

const stamp = (at: Date | undefined) => (at ? pacificDateTime(at) : undefined);

function switchText({ switchState: s }: DeviceRenderAccountRow, unread: string): string {
  switch (s.kind) {
    case 'unread': return unread;
    case 'own': return C.switchOwn(s.on, s.set, stamp(s.setAt));
    case 'onAsOf': return C.switchOnAsOf(pacificDateTime(s.at), s.by);
    case 'default': return C.switchDefault(s.on);
  }
}

function noticeText({ notice: n }: DeviceRenderAccountRow, unread: string): string {
  switch (n.kind) {
    case 'unread': return unread;
    case 'noProfile': return C.noProfile;
    case 'notSeen': return C.noticeNotSeen;
    case 'seen': return C.noticeSeen(stamp(n.at));
    case 'signUp': return C.noticeSignUp(SIGN_UP_STAMP_MS / 60_000);
  }
}

function libraryText({ library: l }: DeviceRenderAccountRow, unread: string): string {
  switch (l.kind) {
    case 'unread': return unread;
    case 'noProfile': return C.noProfile;
    case 'none': return C.none;
    case 'held': return C.libraryHeld(l.tag, stamp(l.at));
  }
}

function expectedText({ expected: e }: DeviceRenderAccountRow, unread: string): string {
  if (e.path === 'unknown') return unread;
  const rest = e.rest === 'device' ? C.pathDevice : C.pathServer;
  const path = e.path === 'drive' ? C.pathDrive(rest) : rest;
  return e.byDefault ? C.pathByDefault(path) : path;
}

/** Mounted only while the panel is open: mounting it is what starts the reads. */
function AccountsBody({ accounts, recent, names, viewerUid, recentFailed, capped }: {
  accounts: AccountSeen[];
} & Pick<DeviceRenderAccountsProps, 'recent' | 'names' | 'viewerUid' | 'recentFailed' | 'capped'>) {
  const reads = useDeviceRenderReads(accounts.map((a) => a.uid), viewerUid);
  const drawn = useMemo(() => drawnByAccount(recent), [recent]);

  if (accounts.length === 0) return <EmptyNote>{C.noAccounts}</EmptyNote>;
  // One wait for all of them, so no row or count shows before the read it depends on.
  if (!reads) return <EmptyNote>{C.loading}</EmptyNote>;

  const { global, profiles } = reads;
  const { rows, summary } = buildDeviceRenderAccounts({ accounts, ...reads, drawn });
  // False when an account appeared after the panel was opened, until it is read.
  const allRead = accounts.every((a) => profiles[a.uid] !== undefined);
  const columns = [C.accountColumn, C.switchColumn, C.noticeColumn, C.libraryColumn, C.expectedColumn, C.drewColumn];
  return (
    <div className="flex flex-col gap-3" data-testid="device-render-accounts">
      <div className="text-xs text-ink">
        {C.forEveryone}:{' '}
        {global ? `${C.globalRender(global.renderOnDevice)}, ${C.globalLibrary(global.deviceLibrary)}` : C.globalFailed};{' '}
        {C.ownDefault(OWN_SWITCH_DEFAULT)}.
      </div>
      {global && !(global.renderOnDevice && global.deviceLibrary) && (
        <div className="text-xs text-accent">{C.offNowNote}</div>
      )}
      <div className="text-xs font-semibold text-ink-strong" role="status">
        {!allRead ? C.loading : (
          <>
            <div>{C.knownOnNotSeen(summary.knownOnNotSeen)}</div>
            {summary.maybeOnNotSeen > 0 && <div>{C.maybeOnNotSeen(summary.maybeOnNotSeen, OWN_SWITCH_DEFAULT)}</div>}
            {summary.withEdges > 0 && <div className="text-accent">{C.withEdges(summary.withEdges)}</div>}
            {summary.noProfile > 0 && <div>{C.noProfiles(summary.noProfile)}</div>}
            {summary.profilesUnread > 0 && <div>{C.profilesUnread(summary.profilesUnread)}</div>}
          </>
        )}
      </div>
      {capped && <div className="text-xs text-accent">{C.capped}</div>}
      <div className="overflow-x-auto">
        {/* Six columns of words: on a phone the table scrolls sideways instead of stacking each cell. */}
        <table className="w-full min-w-[60rem] text-xs tabular-nums">
          <thead>
            <tr className="text-ink-muted">
              {columns.map((c) => (
                <th key={c} scope="col" className="text-left font-medium pb-1 pr-3">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const identity = { uid: r.uid, displayName: names[r.uid] };
              // Not read yet is not the same as a read that failed.
              const unread = profiles[r.uid] === undefined ? C.loading : C.unread;
              return (
                <tr key={r.uid} className="border-t border-line text-ink align-top">
                  <th scope="row" className="py-1 pr-3 text-left font-normal">
                    <Link to={personPath(personKeyFor(identity)!)} className="text-accent hover:underline">
                      {groovePersonLabel(identity)}
                    </Link>
                  </th>
                  <td className="py-1 pr-3">
                    {switchText(r, unread)}
                    {r.edges.map((e) => (
                      <div key={e.kind} className="text-accent">
                        {(e.kind === 'drewWhileOff' ? C.edgeDrewWhileOff : C.edgeNoticeWhileOff)(pacificDateTime(e.at))}
                      </div>
                    ))}
                  </td>
                  <td className="py-1 pr-3">{noticeText(r, unread)}</td>
                  <td className="py-1 pr-3">{libraryText(r, unread)}</td>
                  <td className="py-1 pr-3">{expectedText(r, unread)}</td>
                  <td className="py-1">
                    {recentFailed ? C.unread : r.drawn ? C.drew(r.drawn.here, r.drawn.server) : C.none}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-ink-muted">{C.notes}</p>
    </div>
  );
}

export function DeviceRenderAccounts({ activity, loaded, ...body }: DeviceRenderAccountsProps) {
  const [open, setOpen] = useState(false);
  const accounts = useMemo(() => accountsSeen(activity), [activity]);
  return (
    <Panel title={C.title}>
      {!loaded ? (
        <EmptyNote>{C.loading}</EmptyNote>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className="text-xs text-accent hover:underline"
            >
              {open ? C.hide : C.show(accounts.length)}
            </button>
            {!open && <span className="text-[11px] text-ink-muted">{C.closed}</span>}
          </div>
          {open && <AccountsBody accounts={accounts} {...body} />}
        </>
      )}
    </Panel>
  );
}
