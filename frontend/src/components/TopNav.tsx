import { Link, useLocation } from 'react-router-dom';
import { PiHouseFill, PiListBulletsBold, PiClockFill, PiPencilSimpleFill, PiGearFill, PiQrCodeBold, PiUploadSimpleBold } from 'react-icons/pi';
import { NAV_GAP_CLASS, NAV_MIN_TAP_HEIGHT_CLASS, NAV_ROW_HEIGHT_CLASS, NAV_RULE_CLASS, isNavTabActive, navActionClass, navTabClass } from './topNavLayoutLogic';
import { GrooveSyncSessionMenu, type GrooveSyncSessionMenuProps } from './GrooveSyncSessionMenu';
import { HOME_TAB_STATE } from '@/utils/catalogAddress';
import navCopy from '@/content/nav.json';

interface TopNavProps {
  /** #179: the Groove Sync session control. Present while leading, following
   *  or able to follow; absent draws nothing. */
  session?: GrooveSyncSessionMenuProps | null;
  /** Present only when the current view is a setlist that belongs to a band —
   *  shows a QR button that opens the band's join QR (#252). */
  onShowBandQR?: () => void;
  /** Upload a PDF (#1019): absent hides the button (a build with no Drive client). */
  onUploadPdf?: () => void;
  /** Drive is not connected: the tooltip says it connects Google Drive first. Default false. */
  uploadNeedsDrive?: boolean;
}

export function TopNav({ session, onShowBandQR, onUploadPdf, uploadNeedsDrive = false }: TopNavProps) {
  const location = useLocation();

  const isActive = (path: string) => isNavTabActive(path, location.pathname);

  const tabs: { to: string; label: string; icon: React.ReactNode }[] = [
    { to: '/', label: 'Home', icon: <PiHouseFill className="text-lg" /> },
    { to: '/setlists', label: 'Setlists', icon: <PiListBulletsBold className="text-lg" /> },
    { to: '/history', label: 'History', icon: <PiClockFill className="text-lg" /> },
    { to: '/songforge', label: 'Forge Songs', icon: <PiPencilSimpleFill className="text-lg" /> },
    { to: '/settings', label: 'Settings', icon: <PiGearFill className="text-lg" /> },
  ];

  // All five tabs have to fit without a horizontal scroll at both ends of the
  // range: a 390px phone (icon-only) and a 768px iPad portrait (labelled).
  // Labels turn on at `md` rather than `sm` because the labelled row needed
  // ~745px with six tabs (before #1019 dropped Browse) — at `sm` it overflowed
  // and Settings scrolled off (#278). Five need less; the threshold stays. The
  // nav's overflow-x-auto stays purely as a backstop.
  // Colors come from the theme tokens (src/styles/theme.css), not raw
  // palette classes: the nav is chrome, so it has to move with the theme.
  // Sizing (min tap height, inter-control gap) lives in topNavLayoutLogic.
  // Upload a PDF sits after the tabs and takes back the width Browse freed
  // (#1019 Phase 5); `nav-phone-width.spec.ts` measures it.

  // #635: a follower who steps out of the viewer onto a band setlist gets
  // both the Band QR button and the session pill (then the Return pill), and
  // at 390px that row is ~15px over (~30px at 375). The pill is transient and
  // the one that matters during a session, so below `md` the QR button yields
  // to it and comes back as soon as the pill goes (#179: for a leader and
  // for an offer to follow too, since the pill is the same width).
  const bandQrVisibility = session ? 'hidden md:flex' : 'flex';

  // The header is opaque, with no backdrop-blur (#1142): in the installed app
  // it is the strip under the status bar, and iPadOS 26 blurs the top of the
  // screen unless that strip is one plain colour. bg-ground is bg-chrome
  // without its 5% of see-through.
  // The row's height and the rule under it come from topNavLayoutLogic, so a
  // bar that pins under the header (the setlist filter bar) meets its edge.
  return (
    <header data-app-nav className={`fixed top-0 left-0 right-0 bg-ground ${NAV_RULE_CLASS} border-line pt-[env(safe-area-inset-top)] z-40`}>
      <div className={`flex items-center ${NAV_ROW_HEIGHT_CLASS} px-2 md:px-4`}>
        <Link to="/" state={HOME_TAB_STATE} className="text-lg md:text-xl font-bold text-accent mr-2 md:mr-5 flex-shrink-0">MusicForge</Link>

        <nav className={`flex items-center ${NAV_GAP_CLASS} flex-1 overflow-x-auto`}>
          {tabs.map((tab) => (
            <Link
              key={tab.to}
              to={tab.to}
              state={tab.to === '/' ? HOME_TAB_STATE : undefined}
              className={navTabClass(isActive(tab.to))}
              aria-current={isActive(tab.to) ? 'page' : undefined}
              // Below `md` the tab is an icon alone, so the name has to come
              // from the label rather than the (hidden) text.
              aria-label={tab.label}
            >
              {tab.icon}
              <span className="text-sm font-medium hidden md:inline">{tab.label}</span>
            </Link>
          ))}

          {onShowBandQR && (
            <button
              onClick={onShowBandQR}
              // The 40%/20% forge alphas are this button's own, not tokens —
              // left literal so phase 2 moves no pixels (#268).
              className={`${bandQrVisibility} items-center gap-1.5 shrink-0 px-2 md:px-3 py-1.5 md:ml-2 ${NAV_MIN_TAP_HEIGHT_CLASS} border border-forge-500/40 bg-accent-tint hover:bg-forge-500/20 rounded-full text-accent transition-colors`}
              title="Show band join QR"
              aria-label="Show band join QR"
            >
              <PiQrCodeBold className="text-lg" />
              <span className="text-sm font-medium hidden md:inline">Band QR</span>
            </button>
          )}
        </nav>

        {onUploadPdf && (
          <button
            type="button"
            onClick={onUploadPdf}
            className={navActionClass()}
            aria-label={navCopy.upload.label}
            title={uploadNeedsDrive ? navCopy.upload.needsDriveTitle : navCopy.upload.title}
          >
            <PiUploadSimpleBold className="text-lg" />
          </button>
        )}

        {session && <GrooveSyncSessionMenu {...session} />}
      </div>
    </header>
  );
}
